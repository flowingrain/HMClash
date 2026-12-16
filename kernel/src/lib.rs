//! HMClash 的内核桥接层。
//!
//! 职责：把 OHOS 提供的 TUN fd 与 meow-rs 内核接起来。
//! - 读取 TUN fd 上的裸 IP 包，注入 lwIP 用户态协议栈；
//! - 从 lwIP 栈取出应答包，写回 TUN fd；
//! - lwIP 终止的 TCP 连接交给 meow-rs 的规则引擎转发；
//! - 同时按配置启动 mixed/http/socks5 本地监听入口。
//!
//! 边界：这里只做「包搬运 + 连接转交 + C ABI 生命周期」，协议、规则、DNS、
//! 代理拨号全部由 meow-rs 负责；本 crate 不实现任何代理协议。

use std::collections::HashMap;
use std::ffi::{c_char, c_int, CStr};
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures::{SinkExt, StreamExt};
use meow_common::{ConnType, HostResolver, Metadata, Network, Proxy, ProxyPacketConn, TunnelMode};
use meow_listener::{MixedListener, SnifferRuntime};
use meow_tunnel::statistics::ConnectionInfo;
use meow_tunnel::Tunnel;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::watch;
use tokio::task::JoinHandle;

mod diagnostics;
mod traffic;
use traffic::TrafficCollector;

/// 单个包的最大长度；MTU 1400 远小于该值，留足余量。
const MAX_PACKET: usize = 65535;
/// 与 HmVpnExtAbility 中 VpnConfig.mtu 保持一致。
const TUN_MTU: u16 = 1400;

/// 运行期统计，随 C ABI 一起暴露给 native 层。
///
/// 字段语义对齐首页文案：`rx_bytes` = 下行（写入 TUN 的应答），
/// `tx_bytes` = 上行（从 TUN 读出的请求）。
#[derive(Default)]
pub struct KernelStats {
    pub rx_bytes: AtomicU64,
    pub tx_bytes: AtomicU64,
    pub rx_packets: AtomicU64,
    pub tx_packets: AtomicU64,
    pub running: AtomicBool,
}

/// native 层注入的两个回调：socket 保护（VpnConnection.protect）与
/// 引导 DNS 解析（connection.getAddressesByName）。
///
/// OHOS 上 meow-rs 对出站 socket 是 fail-closed 的：没有 protector 时
/// `connect_tcp` / `bind_udp` 直接返回 `NotConnected`；系统 resolver 也不
/// 可用（libc 的 DNS socket 无法逐 fd 保护），所以必须同时提供 bootstrap
/// resolver。
type ProtectFn = extern "C" fn(c_int) -> c_int;
type ResolveFn = extern "C" fn(*const c_char, *mut c_char, c_int) -> c_int;

#[derive(Clone, Copy)]
struct Hooks {
    protect: Option<ProtectFn>,
    resolve: Option<ResolveFn>,
}

static HOOKS: Mutex<Hooks> = Mutex::new(Hooks {
    protect: None,
    resolve: None,
});

#[cfg(target_env = "ohos")]
struct HookProtector;

#[cfg(target_env = "ohos")]
impl meow_common::SocketProtector for HookProtector {
    fn protect(&self, fd: RawFd) -> io::Result<()> {
        let hook = HOOKS
            .lock()
            .ok()
            .and_then(|hooks| hooks.protect)
            .ok_or_else(|| {
                io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "socket protector hook is not registered",
                )
            })?;
        let rc = hook(fd as c_int);
        if rc == 0 {
            Ok(())
        } else {
            Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                format!("protect socket fd {fd} failed (code {rc})"),
            ))
        }
    }
}

#[cfg(target_env = "ohos")]
struct JsBootstrapResolver;

#[cfg(target_env = "ohos")]
#[async_trait::async_trait]
impl HostResolver for JsBootstrapResolver {
    async fn resolve(&self, host: &str) -> io::Result<IpAddr> {
        let ips = self.resolve_all(host).await?;
        ips.into_iter().next().ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                format!("bootstrap resolver returned no address for {host}"),
            )
        })
    }

    async fn resolve_all(&self, host: &str) -> io::Result<Vec<IpAddr>> {
        let host_owned = host.to_string();
        tokio::task::spawn_blocking(move || resolve_host_blocking(&host_owned))
            .await
            .map_err(|error| io::Error::other(format!("resolve task failed: {error}")))?
    }
}

#[cfg(target_env = "ohos")]
fn resolve_host_blocking(host: &str) -> io::Result<Vec<IpAddr>> {
    let hook = HOOKS
        .lock()
        .ok()
        .and_then(|hooks| hooks.resolve)
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotConnected,
                "bootstrap resolver hook is not registered",
            )
        })?;
    let c_host = std::ffi::CString::new(host)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidInput, error.to_string()))?;
    let mut buf = [0u8; 1024];
    let rc = hook(
        c_host.as_ptr(),
        buf.as_mut_ptr() as *mut c_char,
        buf.len() as c_int,
    );
    if rc != 0 {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("bootstrap resolver failed for {host} (code {rc})"),
        ));
    }
    let end = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
    let text = String::from_utf8_lossy(&buf[..end]);
    let mut ips = Vec::new();
    for part in text.split(|c| c == ',' || c == ';' || c == '\n' || c == ' ') {
        let candidate = part.trim();
        if candidate.is_empty() {
            continue;
        }
        if let Ok(ip) = candidate.parse::<IpAddr>() {
            ips.push(ip);
        }
    }
    if ips.is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("bootstrap resolver returned no valid address for {host}"),
        ));
    }
    Ok(ips)
}

/// 内核句柄：持有统计、停止信号与后台任务。
pub struct Kernel {
    stats: Arc<KernelStats>,
    stop_tx: watch::Sender<bool>,
    tasks: Vec<JoinHandle<()>>,
    core_done: watch::Receiver<bool>,
    tunnel: Tunnel,
    collector: Arc<Mutex<TrafficCollector>>,
}

impl Kernel {
    /// 启动内核：装配配置路由，开始在 TUN fd 上收发包，并拉起配置中的
    /// mixed/http/socks5 监听入口。
    pub async fn start(config_yaml: &str, tun_fd: RawFd) -> Result<Self, String> {
        if config_yaml.trim().is_empty() {
            return Err("config is empty".to_string());
        }
        if tun_fd < 0 {
            return Err("tun fd is invalid".to_string());
        }

        // OHOS 的 VPN 进程必须显式保护出站 socket，并使用外部 bootstrap
        // resolver；必须在 build_config 之前安装，否则配置构建期间的
        // provider 拉取会因 fail-closed 直接失败。
        #[cfg(target_env = "ohos")]
        {
            meow_common::set_socket_protector(Arc::new(HookProtector));
            meow_common::set_bootstrap_host_resolver(Arc::new(JsBootstrapResolver));
        }

        let raw_config = meow_config::parse_raw_yaml(config_yaml)
            .map_err(|e| format!("parse config: {e:#}"))?;
        let provider_cache_dir = meow_config::meow_config_dir();
        let config = meow_config::build_config(raw_config, Some(provider_cache_dir.as_path()))
            .await
            .map_err(|e| format!("load config: {e:#}"))?;

        if config.dns.enabled {
            meow_common::set_host_resolver(Arc::new(
                meow_dns::ResolverHostHook::new_with_proxy_resolver(
                    Arc::clone(&config.dns.resolver),
                    config.dns.proxy_resolver.clone(),
                ),
            ));
        } else {
            meow_common::clear_host_resolver();
        }

        // 在移动 config 字段前取出监听器装配参数。
        let dns_hijack = config.dns.enabled;
        let listener_cfgs = config.listeners.named.clone();
        let lan_acl = Arc::clone(&config.listeners.lan_acl);
        let tcp_keepalive = config.listeners.tcp_keepalive;
        let auth = Arc::clone(&config.auth);
        let sniffer = Arc::new(SnifferRuntime::new(config.sniffer.clone()));
        // TUN 路径的连接以裸 IP:Dport 到达（客户端本地完成 DNS），且 Global
        // 模式不需要域名选路，内建嗅探会因 IP 不在 fake-ip 池而跳过。用一个
        // 强制开启、parse-pure-ip 的专用 sniffer 嗅探 SNI/HTTP Host，仅为让
        // 连接记录显示真实域名；不改写用户 sniffer 配置，不影响规则匹配。
        let mut tun_sniff_cfg = config.sniffer.clone();
        tun_sniff_cfg.enable = true;
        tun_sniff_cfg.parse_pure_ip = true;
        let tun_sniffer = Arc::new(SnifferRuntime::new(tun_sniff_cfg));

        let tunnel = Tunnel::new_with_slot(Arc::clone(&config.dns.resolver_slot));
        tunnel.set_selection_backing(Arc::clone(&config.selection));
        tunnel.set_mode(config.general.mode);
        // 保留连接目标/命中规则/出站/关闭记录，供 v0.3.3 可观测性读取。
        tunnel.set_connection_notes(true);
        tunnel.set_tcp_idle_timeout(config.general.tcp_idle_timeout);
        tunnel.set_process_lookup_mode(config.general.find_process_mode);
        tunnel.set_dialer_registry(config.provider_dialer_registry.clone());
        tunnel.set_dns_outbound_cell(Arc::clone(&config.provider_dns_cell));
        tunnel.update_routing(
            config.proxies,
            config.rules,
            config.sub_rules,
            config.dialer_registry,
        );
        tunnel.spawn_background_tasks();
        let tunnel_handle = tunnel.clone();

        let stats = Arc::new(KernelStats::default());
        let (stop_tx, _) = watch::channel(false);
        let mut tasks: Vec<JoinHandle<()>> = Vec::new();

        // 本地 HTTP/SOCKS5 监听入口（mixed/http/socks5）。
        for nl in listener_cfgs {
            match &nl.spec {
                meow_config::ListenerSpec::Mixed
                | meow_config::ListenerSpec::Http
                | meow_config::ListenerSpec::Socks5 => {
                    let ip: IpAddr = nl.listen.parse().map_err(|e| {
                        format!("listener '{}': invalid listen '{}': {e}", nl.name, nl.listen)
                    })?;
                    let addr = SocketAddr::new(ip, nl.port);
                    let socket = tokio::net::TcpListener::bind(addr).await.map_err(|e| {
                        format!("listener '{}': bind {addr} failed: {e}", nl.name)
                    })?;
                    let bound = socket.local_addr().unwrap_or(addr);
                    let listener = MixedListener::new(tunnel.clone(), bound, nl.name.clone())
                        .with_sniffer(Arc::clone(&sniffer))
                        .with_auth(Arc::clone(&auth))
                        .with_lan_acl(Arc::clone(&lan_acl))
                        .with_max_connections(nl.max_connections)
                        .with_tcp_keepalive(tcp_keepalive)
                        .with_route_override(nl.route_override.clone());
                    tasks.push(tokio::spawn(async move {
                        if let Err(error) = listener.run_on(socket).await {
                            tracing::warn!("mixed listener stopped: {error}");
                        }
                    }));
                }
                other => {
                    tracing::warn!(
                        "listener '{}' type {:?} is not enabled in this build",
                        nl.name,
                        other
                    );
                }
            }
        }

        // TUN fd 与 lwIP 协议栈：读写拆成两个任务，避免互相阻塞。
        let device = TunDevice::new(tun_fd).map_err(|e| format!("tun device: {e}"))?;
        let (mut read_half, mut write_half) = tokio::io::split(device);
        let (stack, tcp_listener, udp_socket) = lwip::NetStack::with_mtu(TUN_MTU)
            .map_err(|e| format!("lwip stack: {e}"))?;
        let core_done = stack.core_done();
        let (mut ingress, mut egress) = stack.split();

        let mut read_stop = stop_tx.subscribe();
        let stats_read = Arc::clone(&stats);
        tasks.push(tokio::spawn(async move {
            let mut buf = vec![0u8; MAX_PACKET];
            loop {
                tokio::select! {
                    _ = wait_stopped(&mut read_stop) => break,
                    result = read_half.read(&mut buf) => {
                        match result {
                            Ok(0) => continue,
                            Ok(n) => {
                                stats_read.tx_bytes.fetch_add(n as u64, Ordering::Relaxed);
                                stats_read.tx_packets.fetch_add(1, Ordering::Relaxed);
                                if ingress.send(buf[..n].to_vec()).await.is_err() {
                                    break;
                                }
                            }
                            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                            Err(error) => {
                                tracing::warn!("read tun failed: {error}");
                                break;
                            }
                        }
                    }
                }
            }
        }));

        let mut write_stop = stop_tx.subscribe();
        let stats_write = Arc::clone(&stats);
        tasks.push(tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = wait_stopped(&mut write_stop) => break,
                    packet = egress.next() => {
                        match packet {
                            Some(Ok(packet)) => {
                                match write_half.write(&packet).await {
                                    Ok(n) => {
                                        stats_write.rx_bytes.fetch_add(n as u64, Ordering::Relaxed);
                                        stats_write.rx_packets.fetch_add(1, Ordering::Relaxed);
                                        if n != packet.len() {
                                            tracing::warn!(
                                                "short tun write: {n}/{} bytes",
                                                packet.len()
                                            );
                                        }
                                    }
                                    Err(error) => {
                                        tracing::warn!("write tun failed: {error}");
                                        break;
                                    }
                                }
                            }
                            Some(Err(error)) => {
                                tracing::warn!("lwip egress failed: {error}");
                                break;
                            }
                            None => break,
                        }
                    }
                }
            }
        }));

        let mut accept_stop = stop_tx.subscribe();
        let tunnel_accept = tunnel.clone();
        let sniffer_accept = Arc::clone(&tun_sniffer);
        let mut tcp_listener = tcp_listener;
        tasks.push(tokio::spawn(async move {
            let mut flows = tokio::task::JoinSet::new();
            loop {
                while flows.try_join_next().is_some() {}
                tokio::select! {
                    _ = wait_stopped(&mut accept_stop) => break,
                    item = tcp_listener.next() => match item {
                        Some((stream, src, dst)) => {
                            let tunnel = tunnel_accept.clone();
                            let sniffer = Arc::clone(&sniffer_accept);
                            flows.spawn(async move {
                                handle_inbound(tunnel, sniffer, stream, src, dst).await;
                            });
                        }
                        None => break,
                    },
                }
            }
            flows.abort_all();
            while flows.join_next().await.is_some() {}
        }));

        tasks.push(tokio::spawn(run_tun_udp(tunnel, udp_socket, dns_hijack)));

        // 连接流量采集：独立于 UI 轮询频率，持续维护会话内连接与游标。
        let collector = Arc::new(Mutex::new(TrafficCollector::new()));
        {
            let collector_task = Arc::clone(&collector);
            let tunnel_collect = tunnel_handle.clone();
            let mut stop = stop_tx.subscribe();
            tasks.push(tokio::spawn(async move {
                let mut ticker = tokio::time::interval(Duration::from_millis(100));
                ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                loop {
                    tokio::select! {
                        _ = wait_stopped(&mut stop) => {
                            let stats = tunnel_collect.statistics();
                            if let Ok(mut guard) = collector_task.lock() {
                                guard.observe(stats.active_connections(), stats.recently_closed());
                            }
                            break;
                        }
                        _ = ticker.tick() => {
                            let stats = tunnel_collect.statistics();
                            if let Ok(mut guard) = collector_task.lock() {
                                guard.observe(stats.active_connections(), stats.recently_closed());
                            }
                        }
                    }
                }
            }));
        }

        stats.running.store(true, Ordering::SeqCst);
        Ok(Self {
            stats,
            stop_tx,
            tasks,
            core_done,
            tunnel: tunnel_handle,
            collector,
        })
    }

    pub fn collector(&self) -> Arc<Mutex<TrafficCollector>> {
        Arc::clone(&self.collector)
    }

    pub fn stats(&self) -> Arc<KernelStats> {
        Arc::clone(&self.stats)
    }

    /// 运行中的 Tunnel 句柄，供 C ABI 在运行期切换策略组节点。
    pub fn tunnel(&self) -> Tunnel {
        self.tunnel.clone()
    }

    pub fn stop_sender(&self) -> watch::Sender<bool> {
        self.stop_tx.clone()
    }

    /// 等待停止信号，随后中止后台任务并等待 lwIP 栈完成清理。
    pub async fn wait(mut self) {
        let mut rx = self.stop_tx.subscribe();
        let _ = rx.wait_for(|value| *value).await;
        for task in &self.tasks {
            task.abort();
        }
        for task in self.tasks.drain(..) {
            let _ = task.await;
        }
        let mut done = self.core_done.clone();
        let _ = tokio::time::timeout(Duration::from_secs(5), done.wait_for(|value| *value)).await;
        self.stats.running.store(false, Ordering::SeqCst);
    }

    pub fn stop(&self) {
        let _ = self.stop_tx.send(true);
        self.stats.running.store(false, Ordering::SeqCst);
    }
}

impl Drop for Kernel {
    fn drop(&mut self) {
        let _ = self.stop_tx.send(true);
    }
}

async fn wait_stopped(rx: &mut watch::Receiver<bool>) {
    let _ = rx.wait_for(|value| *value).await;
}

/// TUN fd 的异步读写包装。
///
/// OHOS 的 `VpnConnection.create()` 返回一个已配置好的 TUN 文件描述符，
/// 每次 read/write 传输一个裸 IP 包（无以太网头、无 virtio 头）。
/// 这里 dup 一份 fd 供内核持有，避免与 ArkTS 侧 `destroy(vpnId)` 的生命周期
/// 冲突，再注册进 tokio reactor。
struct TunDevice {
    inner: tokio::io::unix::AsyncFd<OwnedFd>,
}

impl TunDevice {
    fn new(fd: RawFd) -> io::Result<Self> {
        let dup = unsafe { libc::dup(fd) };
        if dup < 0 {
            return Err(io::Error::last_os_error());
        }
        let owned = unsafe { OwnedFd::from_raw_fd(dup) };
        set_nonblocking(owned.as_raw_fd())?;
        let inner = tokio::io::unix::AsyncFd::new(owned)
            .map_err(|error| io::Error::other(error.to_string()))?;
        Ok(Self { inner })
    }
}

/// 把 fd 设为非阻塞（F_SETFL / O_NONBLOCK）。
fn set_nonblocking(fd: RawFd) -> io::Result<()> {
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags < 0 {
        return Err(io::Error::last_os_error());
    }
    if unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

impl tokio::io::AsyncRead for TunDevice {
    fn poll_read(
        self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
        buf: &mut tokio::io::ReadBuf<'_>,
    ) -> std::task::Poll<io::Result<()>> {
        loop {
            let mut guard = match self.inner.poll_read_ready(cx) {
                std::task::Poll::Ready(Ok(guard)) => guard,
                std::task::Poll::Ready(Err(error)) => {
                    return std::task::Poll::Ready(Err(io::Error::other(error)));
                }
                std::task::Poll::Pending => return std::task::Poll::Pending,
            };
            let unfilled = buf.initialize_unfilled();
            match guard.try_io(|inner| {
                let fd = inner.get_ref().as_raw_fd();
                let n = unsafe {
                    libc::read(fd, unfilled.as_mut_ptr() as *mut libc::c_void, unfilled.len())
                };
                if n < 0 {
                    Err(io::Error::last_os_error())
                } else {
                    Ok(n as usize)
                }
            }) {
                Ok(Ok(n)) => {
                    buf.advance(n);
                    return std::task::Poll::Ready(Ok(()));
                }
                Ok(Err(error)) => return std::task::Poll::Ready(Err(error)),
                Err(_would_block) => continue,
            }
        }
    }
}

impl tokio::io::AsyncWrite for TunDevice {
    fn poll_write(
        self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
        buf: &[u8],
    ) -> std::task::Poll<io::Result<usize>> {
        loop {
            let mut guard = match self.inner.poll_write_ready(cx) {
                std::task::Poll::Ready(Ok(guard)) => guard,
                std::task::Poll::Ready(Err(error)) => {
                    return std::task::Poll::Ready(Err(io::Error::other(error)));
                }
                std::task::Poll::Pending => return std::task::Poll::Pending,
            };
            match guard.try_io(|inner| {
                let fd = inner.get_ref().as_raw_fd();
                let n =
                    unsafe { libc::write(fd, buf.as_ptr() as *const libc::c_void, buf.len()) };
                if n < 0 {
                    Err(io::Error::last_os_error())
                } else {
                    Ok(n as usize)
                }
            }) {
                Ok(Ok(n)) => return std::task::Poll::Ready(Ok(n)),
                Ok(Err(error)) => return std::task::Poll::Ready(Err(error)),
                Err(_would_block) => continue,
            }
        }
    }

    fn poll_flush(
        self: std::pin::Pin<&mut Self>,
        _cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<io::Result<()>> {
        std::task::Poll::Ready(Ok(()))
    }

    fn poll_shutdown(
        self: std::pin::Pin<&mut Self>,
        _cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<io::Result<()>> {
        std::task::Poll::Ready(Ok(()))
    }
}

const TUN_UDP_IDLE: Duration = Duration::from_secs(60);
const TUN_UDP_FLOW_QUEUE: usize = 64;
const TUN_UDP_REPLY_QUEUE: usize = 512;
const TUN_UDP_MAX_FLOWS: usize = 1024;
const TUN_UDP_BUF: usize = 65535;

/// TUN 侧 UDP 分发：lwIP 收包；端口 53 在启用 DNS 时由内核解析器本地应答；
/// 其余按规则路由到出口，并由每流回读任务把应答写回 TUN。
async fn run_tun_udp(tunnel: Tunnel, udp_socket: Box<lwip::UdpSocket>, dns_hijack: bool) {
    let (write_half, mut read_half) = udp_socket.split();
    let (reply_tx, mut reply_rx) =
        tokio::sync::mpsc::channel::<(Vec<u8>, SocketAddr, SocketAddr)>(TUN_UDP_REPLY_QUEUE);
    let mut flows: HashMap<(SocketAddr, SocketAddr), tokio::sync::mpsc::Sender<Vec<u8>>> =
        HashMap::new();
    let mut tasks = tokio::task::JoinSet::new();

    loop {
        tokio::select! {
            packet = read_half.next() => {
                let Some((data, src, dst)) = packet else { break };
                if dns_hijack && dst.port() == 53 {
                    let resolver = tunnel.inner().resolver();
                    let reply_tx_dns = reply_tx.clone();
                    tasks.spawn(async move {
                        match meow_dns::server::DnsServer::handle_query(&data, &resolver).await {
                            Ok(response) => {
                                let _ = reply_tx_dns.send((response, dst, src)).await;
                            }
                            Err(error) => tracing::debug!("tun dns query failed: {error}"),
                        }
                    });
                    continue;
                }

                let key = (src, dst);
                let mut pending = Some(data);
                let existing = flows.get(&key).cloned();
                if let Some(tx) = existing {
                    if !tx.is_closed() {
                        match tx.try_send(pending.take().expect("pending packet")) {
                            Ok(()) | Err(tokio::sync::mpsc::error::TrySendError::Full(_)) => continue,
                            Err(tokio::sync::mpsc::error::TrySendError::Closed(returned)) => {
                                pending = Some(returned);
                            }
                        }
                    }
                    flows.remove(&key);
                }
                if flows.len() >= TUN_UDP_MAX_FLOWS {
                    flows.retain(|_, tx| !tx.is_closed());
                    if flows.len() >= TUN_UDP_MAX_FLOWS {
                        tracing::debug!("tun udp flow table full; dropping datagram {src} -> {dst}");
                        continue;
                    }
                }
                let (tx, rx) = tokio::sync::mpsc::channel::<Vec<u8>>(TUN_UDP_FLOW_QUEUE);
                if let Some(first) = pending.take() {
                    let _ = tx.try_send(first);
                }
                flows.insert(key, tx);
                let tunnel_flow = tunnel.clone();
                let reply_tx_flow = reply_tx.clone();
                tasks.spawn(async move {
                    run_tun_udp_flow(tunnel_flow, src, dst, rx, reply_tx_flow).await;
                });
            }
            reply = reply_rx.recv() => {
                if let Some((data, src, dst)) = reply {
                    if let Err(error) = write_half.send_to(&data, &src, &dst) {
                        if error.kind() != io::ErrorKind::WouldBlock {
                            tracing::debug!("tun udp write failed: {error}");
                        }
                    }
                }
            }
            done = tasks.join_next(), if !tasks.is_empty() => {
                if let Some(Err(error)) = done {
                    tracing::debug!("tun udp task join error: {error}");
                }
            }
        }
    }
    drop(flows);
    tasks.shutdown().await;
}

async fn run_tun_udp_flow(
    tunnel: Tunnel,
    src: SocketAddr,
    dst: SocketAddr,
    mut rx: tokio::sync::mpsc::Receiver<Vec<u8>>,
    reply_tx: tokio::sync::mpsc::Sender<(Vec<u8>, SocketAddr, SocketAddr)>,
) {
    let mut metadata = Metadata {
        network: Network::Udp,
        conn_type: ConnType::Tun,
        src_ip: Some(src.ip()),
        src_port: src.port(),
        dst_ip: Some(dst.ip()),
        dst_port: dst.port(),
        in_name: "tun".into(),
        ..Default::default()
    };
    let inner = tunnel.inner();
    if matches!(
        inner.pre_handle_metadata(&mut metadata),
        meow_tunnel::PreHandleVerdict::Drop
    ) {
        tracing::debug!("tun udp {src} -> {dst}: dropped by metadata pre-handle");
        return;
    }
    let Some(target) = inner.resolve_proxy_lazy(&mut metadata).await else {
        tracing::warn!("tun udp {src} -> {dst}: no matching rule");
        return;
    };
    let conn = match inner
        .dial_udp_with_literal_retry_routed(
            target.adapter.as_ref(),
            &mut metadata,
            &target.rule_name,
            &target.rule_payload,
        )
        .await
    {
        Ok(conn) => Arc::<dyn ProxyPacketConn>::from(conn),
        Err(error) => {
            tracing::warn!(
                "tun udp {src} -> {dst}: dial via {} failed: {error}",
                target.adapter.name()
            );
            return;
        }
    };
    let dst_addr = SocketAddr::new(metadata.dst_ip.unwrap_or(dst.ip()), metadata.dst_port);
    drop(target);

    let conn_reader = Arc::clone(&conn);
    let reply_tx_reader = reply_tx.clone();
    let mut reader = tokio::spawn(async move {
        let mut buf = vec![0u8; TUN_UDP_BUF];
        loop {
            match conn_reader.read_packet(&mut buf).await {
                Ok((n, _from)) => {
                    if reply_tx_reader
                        .send((buf[..n].to_vec(), dst, src))
                        .await
                        .is_err()
                    {
                        break;
                    }
                }
                Err(error) => {
                    tracing::debug!("tun udp reply reader for {src} -> {dst}: {error}");
                    break;
                }
            }
        }
    });

    let mut flush = inner.udp_flush_watch();
    let mut closed = conn.controller_closed();
    loop {
        tokio::select! {
            _ = &mut reader => break,
            _ = &mut closed => break,
            _ = flush.flushed() => break,
            _ = tokio::time::sleep(TUN_UDP_IDLE) => break,
            incoming = rx.recv() => match incoming {
                Some(data) => match conn.write_packet(&data, &dst_addr).await {
                    Ok(n) if n == data.len() => {}
                    Ok(n) => {
                        tracing::debug!("tun udp short write {n}/{} to {dst_addr}", data.len());
                        break;
                    }
                    Err(error) => {
                        tracing::debug!("tun udp upstream write {dst_addr}: {error}");
                        break;
                    }
                },
                None => break,
            }
        }
    }
    reader.abort();
    let _ = conn.close();
}

/// 把一条 lwIP 接受的 TCP 连接交给内核规则引擎。
///
/// `src` 是原始客户端地址，`dst` 是 lwIP 栈还原出的原始目的地址。
async fn handle_inbound(
    tunnel: Tunnel,
    sniffer: Arc<SnifferRuntime>,
    mut stream: lwip::TcpStream,
    src: SocketAddr,
    dst: SocketAddr,
) {
    let mut metadata = Metadata {
        network: Network::Tcp,
        conn_type: ConnType::Tun,
        src_ip: Some(src.ip()),
        src_port: src.port(),
        dst_ip: Some(dst.ip()),
        dst_port: dst.port(),
        in_name: "tun".into(),
        ..Default::default()
    };
    // 在路由前嗅探 TLS SNI / HTTP Host，让连接记录显示真实域名而非裸 IP。
    // lwip::TcpStream 无 peek，故先读一段前缀字节，用 sniff_bytes 嗅探，再把
    // 前缀交给内核回放。专用 tun_sniffer 强制 enable + parse-pure-ip，不受
    // 用户 sniffer 开关影响；短超时避免为不发首包的连接挂住。
    let mut prefix: Vec<u8> = Vec::new();
    let mut buf = [0u8; 2048];
    let deadline = std::time::Instant::now() + Duration::from_millis(200);
    while prefix.len() < 8192 {
        let timeout = deadline.saturating_duration_since(std::time::Instant::now());
        if timeout.is_zero() {
            break;
        }
        let remaining = (8192 - prefix.len()).min(buf.len());
        match tokio::time::timeout(timeout, stream.read(&mut buf[..remaining])).await {
            Ok(Ok(0)) | Ok(Err(_)) | Err(_) => break,
            Ok(Ok(n)) => {
                prefix.extend_from_slice(&buf[..n]);
                // SNI/HTTP Host 通常在首包内，凑够即可提前结束嗅探。
                sniffer.sniff_bytes(&prefix, &mut metadata);
                if !metadata.sniff_host.is_empty() {
                    break;
                }
            }
        }
    }
    meow_tunnel::tcp::handle_tcp_stream(tunnel.inner(), &mut stream, metadata, &mut prefix).await;
}

// ---------------------------------------------------------------------------
// C ABI：供 entry/src/main/cpp/napi_bridge.cpp 调用
// ---------------------------------------------------------------------------

struct RuntimeState {
    stats: Arc<KernelStats>,
    stop_tx: watch::Sender<bool>,
    thread: Option<std::thread::JoinHandle<()>>,
    tunnel: Tunnel,
    handle: tokio::runtime::Handle,
    collector: Arc<Mutex<TrafficCollector>>,
}

static RUNTIME: Mutex<Option<RuntimeState>> = Mutex::new(None);

fn write_err(err_buf: *mut c_char, err_cap: c_int, message: &str) {
    if err_buf.is_null() || err_cap <= 0 {
        return;
    }
    let bytes = message.as_bytes();
    let cap = err_cap as usize;
    let copy_len = bytes.len().min(cap.saturating_sub(1));
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), err_buf as *mut u8, copy_len);
        *err_buf.add(copy_len) = 0;
    }
}

fn c_string_lossy(ptr: *const c_char) -> Option<String> {
    if ptr.is_null() {
        return None;
    }
    unsafe { CStr::from_ptr(ptr) }.to_str().ok().map(str::to_string)
}

/// 设置 meow-rs 资源目录（GeoIP/GeoSite 等），必须在加载配置前调用。
#[no_mangle]
pub unsafe extern "C" fn hmclash_kernel_set_home_dir(
    path: *const c_char,
    err_buf: *mut c_char,
    err_cap: c_int,
) -> c_int {
    write_err(err_buf, err_cap, "");
    let Some(path) = c_string_lossy(path) else {
        write_err(err_buf, err_cap, "home dir must be a valid UTF-8 string");
        return 1;
    };
    if path.trim().is_empty() {
        write_err(err_buf, err_cap, "home dir is empty");
        return 1;
    }
    meow_common::set_home_dir(std::path::PathBuf::from(path));
    0
}

/// 启动内核。返回值：0 成功；1 参数/启动失败；2 已在运行。
#[no_mangle]
pub unsafe extern "C" fn hmclash_kernel_start(
    config: *const c_char,
    tun_fd: c_int,
    protect_cb: Option<ProtectFn>,
    resolve_cb: Option<ResolveFn>,
    err_buf: *mut c_char,
    err_cap: c_int,
) -> c_int {
    write_err(err_buf, err_cap, "");
    let Some(config) = c_string_lossy(config) else {
        write_err(err_buf, err_cap, "config must be a valid UTF-8 string");
        return 1;
    };
    if config.trim().is_empty() {
        write_err(err_buf, err_cap, "config is empty");
        return 1;
    }
    if tun_fd < 0 {
        write_err(err_buf, err_cap, "tun fd is invalid");
        return 1;
    }

    {
        let guard = match RUNTIME.lock() {
            Ok(guard) => guard,
            Err(_) => {
                write_err(err_buf, err_cap, "runtime state poisoned");
                return 1;
            }
        };
        if guard.is_some() {
            write_err(err_buf, err_cap, "kernel is already running");
            return 2;
        }
    }

    if let Ok(mut hooks) = HOOKS.lock() {
        hooks.protect = protect_cb;
        hooks.resolve = resolve_cb;
    }

    type ReadyState = (
        Arc<KernelStats>,
        watch::Sender<bool>,
        Tunnel,
        tokio::runtime::Handle,
        Arc<Mutex<TrafficCollector>>,
    );
    let (ready_tx, ready_rx) =
        std::sync::mpsc::channel::<Result<ReadyState, String>>();

    let thread = match std::thread::Builder::new()
        .name("hmclash-kernel".to_string())
        .spawn(move || {
            let runtime = match tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build()
            {
                Ok(runtime) => runtime,
                Err(error) => {
                    let _ = ready_tx.send(Err(format!("tokio runtime: {error}")));
                    return;
                }
            };
            let handle = runtime.handle().clone();
            diagnostics::clear_logs();
            // 必须用全局订阅器：TUN/UDP/代理任务运行在 Tokio worker 线程，
            // 线程局部 with_default 捕获不到它们的 tracing 事件。
            let _ = tracing::subscriber::set_global_default(
                diagnostics::LogSubscriber::new(diagnostics::log_buffer()),
            );
            tracing::info!("kernel diagnostics log ready");
            runtime.block_on(async move {
                match Kernel::start(&config, tun_fd as RawFd).await {
                    Ok(kernel) => {
                        let stats = kernel.stats();
                        let stop_tx = kernel.stop_sender();
                        let tunnel = kernel.tunnel();
                        let collector = kernel.collector();
                        if ready_tx
                            .send(Ok((stats, stop_tx, tunnel, handle, collector)))
                            .is_err()
                        {
                            return;
                        }
                        kernel.wait().await;
                    }
                    Err(error) => {
                        let _ = ready_tx.send(Err(error));
                    }
                }
            });
        }) {
        Ok(thread) => thread,
        Err(error) => {
            write_err(err_buf, err_cap, &format!("spawn kernel thread: {error}"));
            return 1;
        }
    };

    match ready_rx.recv_timeout(Duration::from_secs(120)) {
        Ok(Ok((stats, stop_tx, tunnel, handle, collector))) => {
            let mut guard = match RUNTIME.lock() {
                Ok(guard) => guard,
                Err(_) => {
                    let _ = stop_tx.send(true);
                    let _ = thread.join();
                    write_err(err_buf, err_cap, "runtime state poisoned");
                    return 1;
                }
            };
            *guard = Some(RuntimeState {
                stats,
                stop_tx,
                thread: Some(thread),
                tunnel,
                handle,
                collector,
            });
            0
        }
        Ok(Err(message)) => {
            let _ = thread.join();
            write_err(err_buf, err_cap, &message);
            1
        }
        Err(error) => {
            let _ = thread.join();
            write_err(
                err_buf,
                err_cap,
                &format!("kernel startup did not finish: {error}"),
            );
            1
        }
    }
}

/// 停止内核并等待后台线程退出。返回 0。
#[no_mangle]
pub extern "C" fn hmclash_kernel_stop() -> c_int {
    let state = match RUNTIME.lock() {
        Ok(mut guard) => guard.take(),
        Err(_) => None,
    };
    if let Some(mut state) = state {
        let _ = state.stop_tx.send(true);
        if let Some(thread) = state.thread.take() {
            let _ = thread.join();
        }
    }
    0
}

/// 当前是否有一个成功的内核实例在运行。返回 1/0。
#[no_mangle]
pub extern "C" fn hmclash_kernel_running() -> c_int {
    match RUNTIME.lock() {
        Ok(guard) => i32::from(guard.is_some()),
        Err(_) => 0,
    }
}

/// 在运行中的内核里切换策略组节点。返回值：0 成功；1 失败。
#[no_mangle]
pub unsafe extern "C" fn hmclash_kernel_select(
    group: *const c_char,
    member: *const c_char,
    err_buf: *mut c_char,
    err_cap: c_int,
) -> c_int {
    write_err(err_buf, err_cap, "");
    let Some(group) = c_string_lossy(group) else {
        write_err(err_buf, err_cap, "group must be a valid UTF-8 string");
        return 1;
    };
    let Some(member) = c_string_lossy(member) else {
        write_err(err_buf, err_cap, "member must be a valid UTF-8 string");
        return 1;
    };
    let (tunnel, handle) = match RUNTIME.lock() {
        Ok(guard) => match guard.as_ref() {
            Some(state) => (state.tunnel.clone(), state.handle.clone()),
            None => {
                write_err(err_buf, err_cap, "kernel is not running");
                return 1;
            }
        },
        Err(_) => {
            write_err(err_buf, err_cap, "runtime state poisoned");
            return 1;
        }
    };
    let route = tunnel.route_snapshot();
    let Some(proxy) = route.proxies.get(group.as_str()).cloned() else {
        write_err(err_buf, err_cap, &format!("proxy group not found: {group}"));
        return 1;
    };
    let Some(selection) = proxy.selection() else {
        write_err(err_buf, err_cap, &format!("proxy is not selectable: {group}"));
        return 1;
    };
    match handle.block_on(selection.set(&member)) {
        Ok(()) => 0,
        Err(error) => {
            write_err(err_buf, err_cap, &format!("select failed: {error}"));
            1
        }
    }
}

/// 切换运行中内核的连接方式：`rule` / `global` / `direct`。
#[no_mangle]
pub unsafe extern "C" fn hmclash_kernel_set_mode(
    mode: *const c_char,
    err_buf: *mut c_char,
    err_cap: c_int,
) -> c_int {
    write_err(err_buf, err_cap, "");
    let Some(mode_text) = c_string_lossy(mode) else {
        write_err(err_buf, err_cap, "mode must be a valid UTF-8 string");
        return 1;
    };
    let tunnel_mode = match mode_text.trim().to_ascii_lowercase().as_str() {
        "rule" => TunnelMode::Rule,
        "global" => TunnelMode::Global,
        "direct" => TunnelMode::Direct,
        _ => {
            write_err(err_buf, err_cap, "mode must be rule, global or direct");
            return 1;
        }
    };
    let tunnel = match RUNTIME.lock() {
        Ok(guard) => match guard.as_ref() {
            Some(state) => state.tunnel.clone(),
            None => {
                write_err(err_buf, err_cap, "kernel is not running");
                return 1;
            }
        },
        Err(_) => {
            write_err(err_buf, err_cap, "runtime state poisoned");
            return 1;
        }
    };
    tunnel.set_mode(tunnel_mode);
    0
}

/// 把单节点探测结果转成结构化 JSON：成功带毫秒，超时与失败分开标记。
fn delay_probe_result(result: Result<u16, meow_proxy::health::UrlTestError>) -> serde_json::Value {
    match result {
        Ok(delay) => serde_json::json!({"state": "success", "delayMs": delay}),
        Err(meow_proxy::health::UrlTestError::Timeout) => {
            serde_json::json!({"state": "timeout", "delayMs": 0})
        }
        Err(meow_proxy::health::UrlTestError::Transport(message)) => {
            serde_json::json!({"state": "failed", "delayMs": 0, "message": message})
        }
    }
}

fn missing_proxy_result(name: &str) -> serde_json::Value {
    serde_json::json!({
        "state": "failed",
        "delayMs": 0,
        "message": format!("proxy not found: {name}")
    })
}

/// 并发探测一组代理/策略组的 HTTP 延迟。
///
/// 输入 `names_json` 为 JSON 字符串数组，输出为 JSON 对象（成员名 ->
/// `{state, delayMs, message?}`，state 为 success / timeout / failed）。
/// 每个探测独立于内核 runtime 执行，避免阻塞内核任务或与 VPN 断开竞态。
/// 返回值：0 成功；1 失败。
#[no_mangle]
pub unsafe extern "C" fn hmclash_kernel_test_delay(
    names_json: *const c_char,
    url: *const c_char,
    timeout_ms: c_int,
    out_buf: *mut c_char,
    out_cap: c_int,
    err_buf: *mut c_char,
    err_cap: c_int,
) -> c_int {
    write_err(err_buf, err_cap, "");
    if out_buf.is_null() || out_cap <= 0 {
        write_err(err_buf, err_cap, "output buffer is invalid");
        return 1;
    }
    write_err(out_buf, out_cap, "");
    let Some(names_json) = c_string_lossy(names_json) else {
        write_err(err_buf, err_cap, "names must be a valid UTF-8 string");
        return 1;
    };
    let Some(url) = c_string_lossy(url) else {
        write_err(err_buf, err_cap, "url must be a valid UTF-8 string");
        return 1;
    };
    let url = url.trim().to_string();
    if url.is_empty() {
        write_err(err_buf, err_cap, "url must not be empty");
        return 1;
    }
    if timeout_ms <= 0 {
        write_err(err_buf, err_cap, "timeout_ms must be positive");
        return 1;
    }
    let names: Vec<String> = match serde_json::from_str(&names_json) {
        Ok(value) => value,
        Err(error) => {
            write_err(err_buf, err_cap, &format!("names must be a JSON string array: {error}"));
            return 1;
        }
    };
    let tunnel = match RUNTIME.lock() {
        Ok(guard) => match guard.as_ref() {
            Some(state) => state.tunnel.clone(),
            None => {
                write_err(err_buf, err_cap, "kernel is not running");
                return 1;
            }
        },
        Err(_) => {
            write_err(err_buf, err_cap, "runtime state poisoned");
            return 1;
        }
    };
    let route = tunnel.route_snapshot();
    let timeout = Duration::from_millis(timeout_ms as u64);
    let runtime = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
        Ok(runtime) => runtime,
        Err(error) => {
            write_err(err_buf, err_cap, &format!("delay runtime: {error}"));
            return 1;
        }
    };
    let map = runtime.block_on(async move {
        let probes = futures::stream::iter(names.into_iter().map(|name| {
            let route = route.clone();
            let url = url.clone();
            async move {
                let outcome = match route.proxies.get(name.as_str()).cloned() {
                    Some(proxy) => delay_probe_result(
                        meow_proxy::health::probe_and_record(&proxy, &url, None, timeout).await,
                    ),
                    None => missing_proxy_result(&name),
                };
                (name, outcome)
            }
        }))
        .buffer_unordered(16);
        let mut probes = std::pin::pin!(probes);
        let mut map = serde_json::Map::new();
        while let Some((name, outcome)) = probes.next().await {
            map.insert(name, outcome);
        }
        map
    });
    let text = serde_json::Value::Object(map).to_string();
    write_err(out_buf, out_cap, &text);
    0
}

#[cfg(target_env = "ohos")]
struct OfflineProbeProtector;

#[cfg(target_env = "ohos")]
impl meow_common::SocketProtector for OfflineProbeProtector {
    fn protect(&self, _fd: RawFd) -> io::Result<()> {
        // 离线测速发生在 VPN 未连接时，不存在需要绕过 VPN 的 TUN 路由。
        Ok(())
    }
}

/// 离线节点延迟探测：在 VPN 未连接时由 UI 进程直接构建配置并探测节点。
///
/// 与运行中的内核共用同一套 meow-rs `probe_and_record`，但使用独立的
/// Tokio runtime 与配置实例；需要外部提供 bootstrap DNS 解析回调。
#[no_mangle]
pub unsafe extern "C" fn hmclash_kernel_probe_delays(
    config_yaml: *const c_char,
    names_json: *const c_char,
    url: *const c_char,
    timeout_ms: c_int,
    resolve_cb: Option<ResolveFn>,
    out_buf: *mut c_char,
    out_cap: c_int,
    err_buf: *mut c_char,
    err_cap: c_int,
) -> c_int {
    write_err(err_buf, err_cap, "");
    if out_buf.is_null() || out_cap <= 0 {
        write_err(err_buf, err_cap, "output buffer is invalid");
        return 1;
    }
    write_err(out_buf, out_cap, "");
    let Some(config_yaml) = c_string_lossy(config_yaml) else {
        write_err(err_buf, err_cap, "config must be a valid UTF-8 string");
        return 1;
    };
    if config_yaml.trim().is_empty() {
        write_err(err_buf, err_cap, "config is empty");
        return 1;
    }
    let Some(names_json) = c_string_lossy(names_json) else {
        write_err(err_buf, err_cap, "names must be a valid UTF-8 string");
        return 1;
    };
    let Some(url) = c_string_lossy(url) else {
        write_err(err_buf, err_cap, "url must be a valid UTF-8 string");
        return 1;
    };
    let url = url.trim().to_string();
    if url.is_empty() {
        write_err(err_buf, err_cap, "url must not be empty");
        return 1;
    }
    if timeout_ms <= 0 {
        write_err(err_buf, err_cap, "timeout_ms must be positive");
        return 1;
    }
    let names: Vec<String> = match serde_json::from_str(&names_json) {
        Ok(value) => value,
        Err(error) => {
            write_err(err_buf, err_cap, &format!("names must be a JSON string array: {error}"));
            return 1;
        }
    };

    #[cfg(target_env = "ohos")]
    {
        if let Ok(mut hooks) = HOOKS.lock() {
            hooks.resolve = resolve_cb;
        }
        meow_common::set_socket_protector(Arc::new(OfflineProbeProtector));
        meow_common::set_bootstrap_host_resolver(Arc::new(JsBootstrapResolver));
    }
    #[cfg(not(target_env = "ohos"))]
    {
        let _ = resolve_cb;
    }

    let timeout = Duration::from_millis(timeout_ms as u64);
    let runtime = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
        Ok(runtime) => runtime,
        Err(error) => {
            write_err(err_buf, err_cap, &format!("delay runtime: {error}"));
            return 1;
        }
    };
    let result = runtime.block_on(async move {
        let raw_config = meow_config::parse_raw_yaml(&config_yaml)
            .map_err(|e| format!("parse config: {e:#}"))?;
        let provider_cache_dir = meow_config::meow_config_dir();
        let config = meow_config::build_config(raw_config, Some(provider_cache_dir.as_path()))
            .await
            .map_err(|e| format!("load config: {e:#}"))?;
        if config.dns.enabled {
            meow_common::set_host_resolver(Arc::new(
                meow_dns::ResolverHostHook::new_with_proxy_resolver(
                    Arc::clone(&config.dns.resolver),
                    config.dns.proxy_resolver.clone(),
                ),
            ));
        } else {
            meow_common::clear_host_resolver();
        }
        let targets: Vec<(String, Option<Arc<dyn Proxy>>)> = names
            .into_iter()
            .map(|name| {
                let proxy = config.proxies.get(name.as_str()).cloned();
                (name, proxy)
            })
            .collect();
        let probes = futures::stream::iter(targets.into_iter().map(|(name, proxy)| {
            let url = url.clone();
            async move {
                let outcome = match proxy {
                    Some(proxy) => delay_probe_result(
                        meow_proxy::health::probe_and_record(&proxy, &url, None, timeout).await,
                    ),
                    None => missing_proxy_result(&name),
                };
                (name, outcome)
            }
        }))
        .buffer_unordered(16);
        let mut probes = std::pin::pin!(probes);
        let mut map = serde_json::Map::new();
        while let Some((name, outcome)) = probes.next().await {
            map.insert(name, outcome);
        }
        Ok::<String, String>(serde_json::Value::Object(map).to_string())
    });
    match result {
        Ok(text) => {
            write_err(out_buf, out_cap, &text);
            0
        }
        Err(message) => {
            write_err(err_buf, err_cap, &message);
            1
        }
    }
}

fn connection_record(info: &ConnectionInfo, closed: bool) -> serde_json::Value {
    let chains: Vec<String> = info.chains.iter().map(|name| name.to_string()).collect();
    serde_json::json!({
        "id": info.id.to_string(),
        "closed": closed,
        "network": info.metadata.network.to_string(),
        "authority": if info.metadata.host.is_empty() {
            info.metadata
                .dst_ip
                .map(|ip| format!("{ip}:{}", info.metadata.dst_port))
                .unwrap_or_default()
        } else {
            format!("{}:{}", info.metadata.host, info.metadata.dst_port)
        },
        "host": info.metadata.host.to_string(),
        "dstIp": info.metadata.dst_ip.map(|ip| ip.to_string()),
        "dstPort": info.metadata.dst_port,
        "rule": info.rule.to_string(),
        "rulePayload": info.rule_payload.to_string(),
        "chains": chains,
    })
}

/// 读取真实连接记录：活动连接与最近关闭连接，供 UI/日志观测规则命中与出站。
#[no_mangle]
pub unsafe extern "C" fn hmclash_kernel_connections(
    out_buf: *mut c_char,
    out_cap: c_int,
    err_buf: *mut c_char,
    err_cap: c_int,
) -> c_int {
    write_err(err_buf, err_cap, "");
    if out_buf.is_null() || out_cap <= 0 {
        write_err(err_buf, err_cap, "output buffer is invalid");
        return 1;
    }
    write_err(out_buf, out_cap, "");
    let tunnel = match RUNTIME.lock() {
        Ok(guard) => match guard.as_ref() {
            Some(state) => state.tunnel.clone(),
            None => {
                write_err(err_buf, err_cap, "kernel is not running");
                return 1;
            }
        },
        Err(_) => {
            write_err(err_buf, err_cap, "runtime state poisoned");
            return 1;
        }
    };
    let stats = tunnel.statistics();
    let mut active = stats.active_connections();
    active.truncate(50);
    let mut closed = stats.recently_closed();
    closed.truncate(50);
    let mut records: Vec<serde_json::Value> =
        active.iter().map(|info| connection_record(info, false)).collect();
    records.extend(closed.iter().map(|detail| connection_record(&detail.info, true)));
    let text = serde_json::json!({
        "active": active.len(),
        "closed": closed.len(),
        "records": records,
    })
    .to_string();
    write_err(out_buf, out_cap, &text);
    0
}

/// 读取运行中内核的策略组快照：仅用于观察（成员、当前成员、存活/延迟），
/// 不改变任何选择；`load-balance` 的 `current` 只是代表成员，不代表单出口。
#[no_mangle]
pub unsafe extern "C" fn hmclash_kernel_groups(
    out_buf: *mut c_char,
    out_cap: c_int,
    err_buf: *mut c_char,
    err_cap: c_int,
) -> c_int {
    write_err(err_buf, err_cap, "");
    if out_buf.is_null() || out_cap <= 0 {
        write_err(err_buf, err_cap, "output buffer is invalid");
        return 1;
    }
    write_err(out_buf, out_cap, "");
    let tunnel = match RUNTIME.lock() {
        Ok(guard) => match guard.as_ref() {
            Some(state) => state.tunnel.clone(),
            None => {
                write_err(err_buf, err_cap, "kernel is not running");
                return 1;
            }
        },
        Err(_) => {
            write_err(err_buf, err_cap, "runtime state poisoned");
            return 1;
        }
    };
    let route = tunnel.route_snapshot();
    let mut names: Vec<String> = route
        .proxies
        .iter()
        .filter(|(_, proxy)| proxy.members().is_some() || proxy.member_proxies().is_some())
        .map(|(name, _)| name.to_string())
        .collect();
    names.sort();
    let mut groups = Vec::new();
    for name in names {
        let Some(proxy) = route.proxies.get(name.as_str()) else {
            continue;
        };
        let members = proxy.members().unwrap_or_default();
        let mut member_states = Vec::new();
        for member in proxy.member_proxies().unwrap_or_default() {
            member_states.push(serde_json::json!({
                "name": member.name(),
                "alive": member.alive(),
                "delay": member.last_delay(),
            }));
        }
        groups.push(serde_json::json!({
            "name": name,
            "type": format!("{:?}", proxy.adapter_type()),
            "current": proxy.current().unwrap_or_default(),
            "members": members,
            "alive": proxy.alive(),
            "delay": proxy.last_delay(),
            "testUrl": proxy.test_url().unwrap_or_default(),
            "memberStates": member_states,
        }));
    }
    let text = serde_json::json!({ "groups": groups }).to_string();
    write_err(out_buf, out_cap, &text);
    0
}

/// 采集连接流量增量：返回 `cursor > after_cursor` 的记录。
///
/// 返回 0 成功；2 输出缓冲区不足（`needed_out` 写所需字节数含结尾 NUL）；1 失败。
/// 输出 JSON：`{ sessionId, cursor, records: [...] }`，每条记录带连接累计
/// `upload`/`download`、`closed`、`action`/`leaf`、目标与 `hostSource`。
#[no_mangle]
pub unsafe extern "C" fn hmclash_kernel_traffic_collect(
    after_cursor: u64,
    out_buf: *mut c_char,
    out_cap: c_int,
    needed_out: *mut c_int,
    err_buf: *mut c_char,
    err_cap: c_int,
) -> c_int {
    write_err(err_buf, err_cap, "");
    let collector = match RUNTIME.lock() {
        Ok(guard) => match guard.as_ref() {
            Some(state) => Arc::clone(&state.collector),
            None => {
                write_err(err_buf, err_cap, "kernel is not running");
                return 1;
            }
        },
        Err(_) => {
            write_err(err_buf, err_cap, "runtime state poisoned");
            return 1;
        }
    };
    let text = match collector.lock() {
        Ok(guard) => guard.snapshot_json(after_cursor),
        Err(_) => {
            write_err(err_buf, err_cap, "traffic collector state poisoned");
            return 1;
        }
    };
    let required = text.len().saturating_add(1);
    if !needed_out.is_null() {
        *needed_out = c_int::try_from(required).unwrap_or(c_int::MAX);
    }
    if out_buf.is_null() || out_cap <= 0 {
        return 2;
    }
    if (out_cap as usize) < required {
        write_err(out_buf, out_cap, "");
        return 2;
    }
    let bytes = text.as_bytes();
    std::ptr::copy_nonoverlapping(bytes.as_ptr(), out_buf as *mut u8, bytes.len());
    *out_buf.add(bytes.len()) = 0;
    0
}

/// 读取累计流量（rx = 下行/写回 TUN，tx = 上行/读自 TUN）。
#[no_mangle]
pub unsafe extern "C" fn hmclash_kernel_traffic(rx: *mut u64, tx: *mut u64) {
    let (rx_value, tx_value) = match RUNTIME.lock() {
        Ok(guard) => match guard.as_ref() {
            Some(state) => (
                state.stats.rx_bytes.load(Ordering::Relaxed),
                state.stats.tx_bytes.load(Ordering::Relaxed),
            ),
            None => (0, 0),
        },
        Err(_) => (0, 0),
    };
    if !rx.is_null() {
        *rx = rx_value;
    }
    if !tx.is_null() {
        *tx = tx_value;
    }
}
