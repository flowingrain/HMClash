#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstring>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "napi/native_api.h"

extern "C" {
// 由 kernel/src/lib.rs 导出（静态库 libhmclash_kernel.a）。
int hmclash_kernel_start(const char *config, int tun_fd,
                         int (*protect_cb)(int),
                         int (*resolve_cb)(const char *, char *, int),
                         char *err_buf, int err_cap);
int hmclash_kernel_stop(void);
int hmclash_kernel_running(void);
int hmclash_kernel_select(const char *group, const char *member,
                          char *err_buf, int err_cap);
int hmclash_kernel_set_mode(const char *mode, char *err_buf, int err_cap);
int hmclash_kernel_test_delay(const char *names_json, const char *url,
                              int timeout_ms, char *out_buf, int out_cap,
                              char *err_buf, int err_cap);
int hmclash_kernel_probe_delays(const char *config_yaml, const char *names_json,
                                const char *url, int timeout_ms,
                                int (*resolve_cb)(const char *, char *, int),
                                char *out_buf, int out_cap,
                                char *err_buf, int err_cap);
int hmclash_kernel_connections(char *out_buf, int out_cap,
                               char *err_buf, int err_cap);
int hmclash_kernel_groups(char *out_buf, int out_cap, char *err_buf, int err_cap);
int hmclash_kernel_set_home_dir(const char *path, char *err_buf, int err_cap);
int hmclash_kernel_traffic_collect(uint64_t after_cursor, char *out_buf, int out_cap,
                                   int *needed_out, char *err_buf, int err_cap);
void hmclash_kernel_traffic(uint64_t *rx, uint64_t *tx);
}

namespace {

constexpr size_t kMaxErrorLen = 512;

// ---------------------------------------------------------------------------
// 结果对象与字符串读取
// ---------------------------------------------------------------------------
napi_value MakeResult(napi_env env, bool ok, const char *code, const char *message) {
  napi_value object = nullptr;
  napi_create_object(env, &object);
  napi_value okValue = nullptr;
  napi_get_boolean(env, ok, &okValue);
  napi_set_named_property(env, object, "ok", okValue);
  if (code != nullptr && code[0] != '\0') {
    napi_value codeValue = nullptr;
    napi_create_string_utf8(env, code, NAPI_AUTO_LENGTH, &codeValue);
    napi_set_named_property(env, object, "code", codeValue);
  }
  if (message != nullptr && message[0] != '\0') {
    napi_value messageValue = nullptr;
    napi_create_string_utf8(env, message, NAPI_AUTO_LENGTH, &messageValue);
    napi_set_named_property(env, object, "message", messageValue);
  }
  return object;
}

napi_value Err(napi_env env, const char *code, const char *message) {
  return MakeResult(env, false, code, message);
}

napi_value Ok(napi_env env) { return MakeResult(env, true, nullptr, nullptr); }

bool ReadString(napi_env env, napi_value value, std::string &out) {
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_string) return false;
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) return false;
  out.resize(length);
  if (length == 0) return true;
  return napi_get_value_string_utf8(env, value, &out[0], length + 1, &length) == napi_ok;
}

bool ReadInt32(napi_env env, napi_value value, int32_t &out) {
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_number) return false;
  return napi_get_value_int32(env, value, &out) == napi_ok;
}

bool ReadBool(napi_env env, napi_value value, bool &out) {
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_boolean) return false;
  return napi_get_value_bool(env, value, &out) == napi_ok;
}

bool IsFunction(napi_env env, napi_value value) {
  napi_valuetype type = napi_undefined;
  return napi_typeof(env, value, &type) == napi_ok && type == napi_function;
}

napi_value ResolvePromise(napi_env env, napi_deferred deferred, napi_value value) {
  napi_resolve_deferred(env, deferred, value);
  napi_value undefined = nullptr;
  napi_get_undefined(env, &undefined);
  return undefined;
}

// ---------------------------------------------------------------------------
// 保护 / 解析请求：native 线程同步等待 JS 线程完成回调
// ---------------------------------------------------------------------------
struct Ticket {
  std::mutex mutex;
  std::condition_variable cv;
  bool done = false;
  bool ok = false;
  std::string message;
  std::string addresses;
};

std::mutex g_mutex;
std::mutex g_ticket_mutex;
std::map<int, std::shared_ptr<Ticket>> g_tickets;
int g_next_ticket = 1;

napi_threadsafe_function g_protect_tsfn = nullptr;
napi_threadsafe_function g_resolve_tsfn = nullptr;
napi_threadsafe_function g_traffic_tsfn = nullptr;
napi_threadsafe_function g_probe_resolve_tsfn = nullptr;

std::atomic<bool> g_active{false};
std::atomic<bool> g_probe_active{false};
bool g_pending = false;

struct ProtectReq {
  int ticket = 0;
  int fd = -1;
};

struct ResolveReq {
  int ticket = 0;
  std::string host;
};

struct TrafficData {
  uint64_t rx = 0;
  uint64_t tx = 0;
};

void CompleteTicket(int ticketId, bool ok, const std::string &message,
                    const std::string &addresses) {
  std::shared_ptr<Ticket> ticket;
  {
    std::lock_guard<std::mutex> lock(g_ticket_mutex);
    auto it = g_tickets.find(ticketId);
    if (it == g_tickets.end()) return;
    ticket = it->second;
    g_tickets.erase(it);
  }
  {
    std::lock_guard<std::mutex> lock(ticket->mutex);
    ticket->done = true;
    ticket->ok = ok;
    ticket->message = message;
    ticket->addresses = addresses;
  }
  ticket->cv.notify_all();
}

void FailTicket(int ticketId, const std::string &message) {
  CompleteTicket(ticketId, false, message, "");
}

void FailAllTickets(const std::string &message) {
  std::map<int, std::shared_ptr<Ticket>> tickets;
  {
    std::lock_guard<std::mutex> lock(g_ticket_mutex);
    tickets.swap(g_tickets);
  }
  for (auto &entry : tickets) {
    auto &ticket = entry.second;
    {
      std::lock_guard<std::mutex> lock(ticket->mutex);
      ticket->done = true;
      ticket->ok = false;
      ticket->message = message;
    }
    ticket->cv.notify_all();
  }
}

void ProtectCallJs(napi_env env, napi_value jsCallback, void *context, void *data) {
  std::unique_ptr<ProtectReq> req(static_cast<ProtectReq *>(data));
  if (env == nullptr || jsCallback == nullptr || req == nullptr) {
    if (req != nullptr) FailTicket(req->ticket, "protect callback unavailable");
    return;
  }
  napi_value undefined = nullptr;
  napi_get_undefined(env, &undefined);
  napi_value argv[2] = {nullptr, nullptr};
  napi_create_int32(env, req->fd, &argv[0]);
  napi_create_int32(env, req->ticket, &argv[1]);
  napi_value result = nullptr;
  napi_status status = napi_call_function(env, undefined, jsCallback, 2, argv, &result);
  if (status != napi_ok) {
    bool pending = false;
    napi_is_exception_pending(env, &pending);
    if (pending) {
      napi_value exception = nullptr;
      napi_get_and_clear_last_exception(env, &exception);
    }
    FailTicket(req->ticket, "failed to dispatch protect callback");
  }
}

void ResolveCallJs(napi_env env, napi_value jsCallback, void *context, void *data) {
  std::unique_ptr<ResolveReq> req(static_cast<ResolveReq *>(data));
  if (env == nullptr || jsCallback == nullptr || req == nullptr) {
    if (req != nullptr) FailTicket(req->ticket, "resolve callback unavailable");
    return;
  }
  napi_value undefined = nullptr;
  napi_get_undefined(env, &undefined);
  napi_value argv[2] = {nullptr, nullptr};
  napi_create_string_utf8(env, req->host.c_str(), NAPI_AUTO_LENGTH, &argv[0]);
  napi_create_int32(env, req->ticket, &argv[1]);
  napi_value result = nullptr;
  napi_status status = napi_call_function(env, undefined, jsCallback, 2, argv, &result);
  if (status != napi_ok) {
    bool pending = false;
    napi_is_exception_pending(env, &pending);
    if (pending) {
      napi_value exception = nullptr;
      napi_get_and_clear_last_exception(env, &exception);
    }
    FailTicket(req->ticket, "failed to dispatch resolve callback");
  }
}

void TrafficCallJs(napi_env env, napi_value jsCallback, void *context, void *data) {
  std::unique_ptr<TrafficData> traffic(static_cast<TrafficData *>(data));
  if (env == nullptr || jsCallback == nullptr || traffic == nullptr) return;
  napi_value undefined = nullptr;
  napi_get_undefined(env, &undefined);
  napi_value argv[2] = {nullptr, nullptr};
  napi_create_double(env, static_cast<double>(traffic->rx), &argv[0]);
  napi_create_double(env, static_cast<double>(traffic->tx), &argv[1]);
  napi_value result = nullptr;
  napi_status status = napi_call_function(env, undefined, jsCallback, 2, argv, &result);
  if (status != napi_ok) {
    bool pending = false;
    napi_is_exception_pending(env, &pending);
    if (pending) {
      napi_value exception = nullptr;
      napi_get_and_clear_last_exception(env, &exception);
    }
  }
}

// 由 Rust 内核线程同步调用：投递到 JS 线程并等待 protectDone。
int ProtectFdC(int fd) {
  napi_threadsafe_function tsfn = nullptr;
  int ticketId = 0;
  std::shared_ptr<Ticket> ticket = std::make_shared<Ticket>();
  {
    std::lock_guard<std::mutex> lock(g_mutex);
    tsfn = g_protect_tsfn;
    if (tsfn == nullptr) return 1;
    std::lock_guard<std::mutex> ticketLock(g_ticket_mutex);
    ticketId = g_next_ticket++;
    g_tickets[ticketId] = ticket;
  }
  auto *req = new ProtectReq();
  req->ticket = ticketId;
  req->fd = fd;
  if (napi_call_threadsafe_function(tsfn, req, napi_tsfn_nonblocking) != napi_ok) {
    delete req;
    std::lock_guard<std::mutex> lock(g_ticket_mutex);
    g_tickets.erase(ticketId);
    return 1;
  }
  std::unique_lock<std::mutex> lock(ticket->mutex);
  bool finished = ticket->cv.wait_for(lock, std::chrono::seconds(8),
                                      [&] { return ticket->done; });
  if (!finished) {
    lock.unlock();
    std::lock_guard<std::mutex> ticketLock(g_ticket_mutex);
    g_tickets.erase(ticketId);
    return 1;
  }
  return ticket->ok ? 0 : 1;
}

// 由 Rust 内核（spawn_blocking 线程）同步调用：投递到 JS 线程并等待 resolveDone。
int ResolveHostWithTsfn(napi_threadsafe_function tsfn, const char *host, char *out,
                        int outLen) {
  if (host == nullptr || out == nullptr || outLen <= 0) return 1;
  out[0] = '\0';
  if (tsfn == nullptr) return 1;
  int ticketId = 0;
  std::shared_ptr<Ticket> ticket = std::make_shared<Ticket>();
  {
    std::lock_guard<std::mutex> ticketLock(g_ticket_mutex);
    ticketId = g_next_ticket++;
    g_tickets[ticketId] = ticket;
  }
  auto *req = new ResolveReq();
  req->ticket = ticketId;
  req->host = host;
  if (napi_call_threadsafe_function(tsfn, req, napi_tsfn_nonblocking) != napi_ok) {
    delete req;
    std::lock_guard<std::mutex> lock(g_ticket_mutex);
    g_tickets.erase(ticketId);
    return 1;
  }
  std::unique_lock<std::mutex> lock(ticket->mutex);
  bool finished = ticket->cv.wait_for(lock, std::chrono::seconds(8),
                                      [&] { return ticket->done; });
  if (!finished) {
    lock.unlock();
    std::lock_guard<std::mutex> ticketLock(g_ticket_mutex);
    g_tickets.erase(ticketId);
    return 1;
  }
  if (!ticket->ok || ticket->addresses.empty()) return 1;
  size_t copyLen = ticket->addresses.size();
  if (copyLen >= static_cast<size_t>(outLen)) copyLen = static_cast<size_t>(outLen) - 1;
  std::memcpy(out, ticket->addresses.data(), copyLen);
  out[copyLen] = '\0';
  return 0;
}

int ResolveHostC(const char *host, char *out, int outLen) {
  napi_threadsafe_function tsfn = nullptr;
  {
    std::lock_guard<std::mutex> lock(g_mutex);
    tsfn = g_resolve_tsfn;
  }
  return ResolveHostWithTsfn(tsfn, host, out, outLen);
}

int ProbeResolveHostC(const char *host, char *out, int outLen) {
  napi_threadsafe_function tsfn = nullptr;
  {
    std::lock_guard<std::mutex> lock(g_mutex);
    tsfn = g_probe_resolve_tsfn;
  }
  return ResolveHostWithTsfn(tsfn, host, out, outLen);
}

// ---------------------------------------------------------------------------
// 流量轮询线程
// ---------------------------------------------------------------------------
std::thread g_poller;
std::mutex g_poller_mutex;
std::condition_variable g_poller_cv;
bool g_poller_stop = true;

void PollerLoop() {
  while (true) {
    {
      std::unique_lock<std::mutex> lock(g_poller_mutex);
      if (g_poller_cv.wait_for(lock, std::chrono::milliseconds(500),
                               [] { return g_poller_stop; })) {
        return;
      }
    }
    uint64_t rx = 0;
    uint64_t tx = 0;
    hmclash_kernel_traffic(&rx, &tx);
    std::lock_guard<std::mutex> lock(g_mutex);
    napi_threadsafe_function tsfn = g_traffic_tsfn;
    if (tsfn != nullptr) {
      auto *data = new TrafficData();
      data->rx = rx;
      data->tx = tx;
      if (napi_call_threadsafe_function(tsfn, data, napi_tsfn_nonblocking) != napi_ok) {
        delete data;
      }
    }
  }
}

void StartPoller() {
  {
    std::lock_guard<std::mutex> lock(g_poller_mutex);
    g_poller_stop = false;
  }
  if (g_poller.joinable()) g_poller.join();
  g_poller = std::thread(PollerLoop);
}

void StopPoller() {
  {
    std::lock_guard<std::mutex> lock(g_poller_mutex);
    g_poller_stop = true;
  }
  g_poller_cv.notify_all();
  if (g_poller.joinable()) g_poller.join();
}

void ReleaseTsfn(napi_threadsafe_function &tsfn) {
  if (tsfn != nullptr) {
    napi_release_threadsafe_function(tsfn, napi_tsfn_abort);
    tsfn = nullptr;
  }
}

// ---------------------------------------------------------------------------
// 异步启动（promise）：避免阻塞 JS 线程导致 protect 回调无法执行
// ---------------------------------------------------------------------------
struct StartWork {
  std::string config;
  int tunFd = -1;
  napi_deferred deferred = nullptr;
  napi_async_work work = nullptr;
  int result = 1;
  char error[kMaxErrorLen] = {0};
};

void StartExecute(napi_env env, void *data) {
  auto *work = static_cast<StartWork *>(data);
  work->error[0] = '\0';
  work->result = hmclash_kernel_start(work->config.c_str(), work->tunFd, ProtectFdC,
                                      ResolveHostC, work->error,
                                      static_cast<int>(sizeof(work->error)));
}

void ReleaseCallbackTsfns() {
  std::lock_guard<std::mutex> lock(g_mutex);
  ReleaseTsfn(g_protect_tsfn);
  ReleaseTsfn(g_resolve_tsfn);
}

void StartComplete(napi_env env, napi_status status, void *data) {
  auto *work = static_cast<StartWork *>(data);
  napi_value resultObject = nullptr;
  if (status == napi_ok && work->result == 0) {
    g_active.store(true);
    StartPoller();
    resultObject = Ok(env);
  } else {
    const char *code = "KERNEL_START_FAILED";
    if (status != napi_ok) code = "ASYNC_WORK_FAILED";
    if (work->result == 2) code = "ALREADY_RUNNING";
    resultObject = Err(env, code, work->error);
    ReleaseCallbackTsfns();
  }
  {
    std::lock_guard<std::mutex> lock(g_mutex);
    g_pending = false;
  }
  if (work->deferred != nullptr) {
    napi_resolve_deferred(env, work->deferred, resultObject);
  }
  if (work->work != nullptr) {
    napi_delete_async_work(env, work->work);
  }
  delete work;
}

napi_status CreateCallbackTsfn(napi_env env, napi_value fn, const char *name,
                               napi_threadsafe_function_call_js callJs,
                               napi_threadsafe_function *out) {
  napi_value resourceName = nullptr;
  napi_create_string_utf8(env, name, NAPI_AUTO_LENGTH, &resourceName);
  return napi_create_threadsafe_function(env, fn, nullptr, resourceName, 0, 1, nullptr,
                                         nullptr, nullptr, callJs, out);
}

napi_value Start(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3] = {nullptr, nullptr, nullptr};
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  napi_deferred deferred = nullptr;
  napi_value promise = nullptr;
  napi_create_promise(env, &deferred, &promise);

  if (argc < 2) {
    return ResolvePromise(env, deferred,
                          Err(env, "INVALID_ARGUMENT", "start requires config and tunFd"));
  }
  std::string config;
  int32_t tunFd = -1;
  if (!ReadString(env, args[0], config) || !ReadInt32(env, args[1], tunFd)) {
    return ResolvePromise(
        env, deferred,
        Err(env, "INVALID_ARGUMENT", "config must be string, tunFd must be number"));
  }
  if (config.empty()) {
    return ResolvePromise(env, deferred,
                          Err(env, "INVALID_ARGUMENT", "config must not be empty"));
  }
  if (tunFd < 0) {
    return ResolvePromise(env, deferred,
                          Err(env, "INVALID_ARGUMENT", "tunFd must be non-negative"));
  }

  napi_value protectFn = nullptr;
  napi_value resolveFn = nullptr;
  bool hasProtect = false;
  bool hasResolve = false;
  if (argc >= 3) {
    napi_valuetype callbacksType = napi_undefined;
    if (napi_typeof(env, args[2], &callbacksType) == napi_ok &&
        callbacksType == napi_object) {
      napi_value value = nullptr;
      if (napi_get_named_property(env, args[2], "protect", &value) == napi_ok &&
          IsFunction(env, value)) {
        protectFn = value;
        hasProtect = true;
      }
      if (napi_get_named_property(env, args[2], "resolve", &value) == napi_ok &&
          IsFunction(env, value)) {
        resolveFn = value;
        hasResolve = true;
      }
    }
  }

  {
    std::lock_guard<std::mutex> lock(g_mutex);
    if (g_pending || g_active.load()) {
      return ResolvePromise(env, deferred,
                            Err(env, "ALREADY_RUNNING", "native bridge is already running"));
    }
    g_pending = true;
  }

  if (hasProtect) {
    napi_threadsafe_function tsfn = nullptr;
    napi_status status =
        CreateCallbackTsfn(env, protectFn, "hmclash_protect", ProtectCallJs, &tsfn);
    if (status != napi_ok) {
      std::lock_guard<std::mutex> lock(g_mutex);
      g_pending = false;
      return ResolvePromise(env, deferred,
                            Err(env, "CALLBACK_REGISTER_FAILED",
                                "cannot register protect callback"));
    }
    std::lock_guard<std::mutex> lock(g_mutex);
    g_protect_tsfn = tsfn;
  }
  if (hasResolve) {
    napi_threadsafe_function tsfn = nullptr;
    napi_status status =
        CreateCallbackTsfn(env, resolveFn, "hmclash_resolve", ResolveCallJs, &tsfn);
    if (status != napi_ok) {
      std::lock_guard<std::mutex> lock(g_mutex);
      g_pending = false;
      ReleaseTsfn(g_protect_tsfn);
      return ResolvePromise(env, deferred,
                            Err(env, "CALLBACK_REGISTER_FAILED",
                                "cannot register resolve callback"));
    }
    std::lock_guard<std::mutex> lock(g_mutex);
    g_resolve_tsfn = tsfn;
  }

  auto *work = new StartWork();
  work->config = config;
  work->tunFd = tunFd;
  work->deferred = deferred;
  napi_value resourceName = nullptr;
  napi_create_string_utf8(env, "hmclash_start", NAPI_AUTO_LENGTH, &resourceName);
  napi_status status =
      napi_create_async_work(env, nullptr, resourceName, StartExecute, StartComplete, work,
                             &work->work);
  if (status != napi_ok) {
    delete work;
    ReleaseCallbackTsfns();
    {
      std::lock_guard<std::mutex> lock(g_mutex);
      g_pending = false;
    }
    return ResolvePromise(env, deferred,
                          Err(env, "ASYNC_WORK_FAILED", "cannot queue kernel start"));
  }
  napi_queue_async_work(env, work->work);
  return promise;
}

// ---------------------------------------------------------------------------
// stop / onTraffic / state / 回调完成接口
// ---------------------------------------------------------------------------
napi_value Stop(napi_env env, napi_callback_info info) {
  FailAllTickets("kernel is stopping");
  hmclash_kernel_stop();
  StopPoller();
  {
    std::lock_guard<std::mutex> lock(g_mutex);
    ReleaseTsfn(g_protect_tsfn);
    ReleaseTsfn(g_resolve_tsfn);
    ReleaseTsfn(g_traffic_tsfn);
    g_active.store(false);
    g_pending = false;
  }
  return Ok(env);
}

napi_value SetTrafficCallback(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1] = {nullptr};
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 1) {
    return Err(env, "INVALID_ARGUMENT", "onTraffic requires a callback");
  }
  if (!IsFunction(env, args[0])) {
    return Err(env, "INVALID_ARGUMENT", "onTraffic callback must be a function");
  }
  napi_threadsafe_function tsfn = nullptr;
  napi_status status =
      CreateCallbackTsfn(env, args[0], "hmclash_traffic", TrafficCallJs, &tsfn);
  if (status != napi_ok) {
    return Err(env, "CALLBACK_REGISTER_FAILED", "cannot retain traffic callback");
  }
  std::lock_guard<std::mutex> lock(g_mutex);
  ReleaseTsfn(g_traffic_tsfn);
  g_traffic_tsfn = tsfn;
  return Ok(env);
}

napi_value State(napi_env env, napi_callback_info info) {
  napi_value object = nullptr;
  napi_create_object(env, &object);
  napi_value running = nullptr;
  napi_get_boolean(env, hmclash_kernel_running() != 0, &running);
  napi_set_named_property(env, object, "running", running);
  return object;
}

struct DelayWork {
  std::string names;
  std::string url;
  int timeoutMs = 5000;
  std::vector<char> output;
  napi_deferred deferred = nullptr;
  napi_async_work work = nullptr;
  int result = 1;
  char error[kMaxErrorLen] = {0};
};

void DelayExecute(napi_env env, void *data) {
  auto *work = static_cast<DelayWork *>(data);
  work->error[0] = '\0';
  work->output.resize(64 * 1024);
  work->output[0] = '\0';
  work->result = hmclash_kernel_test_delay(
      work->names.c_str(), work->url.c_str(), work->timeoutMs, work->output.data(),
      static_cast<int>(work->output.size()), work->error,
      static_cast<int>(sizeof(work->error)));
}

void DelayComplete(napi_env env, napi_status status, void *data) {
  auto *work = static_cast<DelayWork *>(data);
  napi_value resultObject = nullptr;
  if (status == napi_ok && work->result == 0) {
    resultObject = Ok(env);
    std::string results = work->output.empty() ? "{}" : work->output.data();
    napi_value resultsValue = nullptr;
    napi_create_string_utf8(env, results.c_str(), NAPI_AUTO_LENGTH, &resultsValue);
    napi_set_named_property(env, resultObject, "results", resultsValue);
  } else {
    const char *code = "DELAY_TEST_FAILED";
    if (status != napi_ok) code = "ASYNC_WORK_FAILED";
    resultObject = Err(env, code, work->error);
  }
  if (work->deferred != nullptr) {
    napi_resolve_deferred(env, work->deferred, resultObject);
  }
  if (work->work != nullptr) {
    napi_delete_async_work(env, work->work);
  }
  delete work;
}

napi_value TestDelay(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3] = {nullptr, nullptr, nullptr};
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  napi_deferred deferred = nullptr;
  napi_value promise = nullptr;
  napi_create_promise(env, &deferred, &promise);

  if (argc < 3) {
    return ResolvePromise(
        env, deferred,
        Err(env, "INVALID_ARGUMENT", "testDelay requires names, url and timeoutMs"));
  }
  std::string names;
  std::string url;
  int32_t timeoutMs = 5000;
  if (!ReadString(env, args[0], names) || !ReadString(env, args[1], url) ||
      !ReadInt32(env, args[2], timeoutMs)) {
    return ResolvePromise(
        env, deferred,
        Err(env, "INVALID_ARGUMENT",
            "names and url must be strings, timeoutMs must be number"));
  }
  if (names.empty() || url.empty() || timeoutMs <= 0) {
    return ResolvePromise(
        env, deferred,
        Err(env, "INVALID_ARGUMENT", "names, url and timeoutMs must be non-empty"));
  }

  auto *work = new DelayWork();
  work->names = names;
  work->url = url;
  work->timeoutMs = timeoutMs;
  work->deferred = deferred;
  napi_value resourceName = nullptr;
  napi_create_string_utf8(env, "hmclash_test_delay", NAPI_AUTO_LENGTH, &resourceName);
  napi_status status = napi_create_async_work(env, nullptr, resourceName, DelayExecute,
                                              DelayComplete, work, &work->work);
  if (status != napi_ok) {
    delete work;
    return ResolvePromise(env, deferred,
                          Err(env, "ASYNC_WORK_FAILED", "cannot queue delay test"));
  }
  napi_queue_async_work(env, work->work);
  return promise;
}

struct ProbeWork {
  std::string config;
  std::string names;
  std::string url;
  int timeoutMs = 5000;
  std::vector<char> output;
  napi_deferred deferred = nullptr;
  napi_async_work work = nullptr;
  int result = 1;
  char error[kMaxErrorLen] = {0};
};

void ProbeExecute(napi_env env, void *data) {
  auto *work = static_cast<ProbeWork *>(data);
  work->error[0] = '\0';
  work->output.resize(64 * 1024);
  work->output[0] = '\0';
  work->result = hmclash_kernel_probe_delays(
      work->config.c_str(), work->names.c_str(), work->url.c_str(), work->timeoutMs,
      ProbeResolveHostC, work->output.data(), static_cast<int>(work->output.size()),
      work->error, static_cast<int>(sizeof(work->error)));
}

void ProbeComplete(napi_env env, napi_status status, void *data) {
  auto *work = static_cast<ProbeWork *>(data);
  napi_value resultObject = nullptr;
  if (status == napi_ok && work->result == 0) {
    resultObject = Ok(env);
    std::string results = work->output.empty() ? "{}" : work->output.data();
    napi_value resultsValue = nullptr;
    napi_create_string_utf8(env, results.c_str(), NAPI_AUTO_LENGTH, &resultsValue);
    napi_set_named_property(env, resultObject, "results", resultsValue);
  } else {
    const char *code = "DELAY_TEST_FAILED";
    if (status != napi_ok) code = "ASYNC_WORK_FAILED";
    resultObject = Err(env, code, work->error);
  }
  {
    std::lock_guard<std::mutex> lock(g_mutex);
    ReleaseTsfn(g_probe_resolve_tsfn);
  }
  g_probe_active.store(false);
  if (work->deferred != nullptr) {
    napi_resolve_deferred(env, work->deferred, resultObject);
  }
  if (work->work != nullptr) {
    napi_delete_async_work(env, work->work);
  }
  delete work;
}

napi_value ProbeDelays(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value args[5] = {nullptr, nullptr, nullptr, nullptr, nullptr};
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  napi_deferred deferred = nullptr;
  napi_value promise = nullptr;
  napi_create_promise(env, &deferred, &promise);

  if (argc < 4) {
    return ResolvePromise(
        env, deferred,
        Err(env, "INVALID_ARGUMENT", "probeDelays requires config, names, url and timeoutMs"));
  }
  std::string config;
  std::string names;
  std::string url;
  int32_t timeoutMs = 5000;
  if (!ReadString(env, args[0], config) || !ReadString(env, args[1], names) ||
      !ReadString(env, args[2], url) || !ReadInt32(env, args[3], timeoutMs)) {
    return ResolvePromise(
        env, deferred,
        Err(env, "INVALID_ARGUMENT",
            "config, names and url must be strings, timeoutMs must be number"));
  }
  if (config.empty() || names.empty() || url.empty() || timeoutMs <= 0) {
    return ResolvePromise(
        env, deferred,
        Err(env, "INVALID_ARGUMENT", "config, names, url and timeoutMs must be non-empty"));
  }

  napi_value resolveFn = nullptr;
  bool hasResolve = false;
  if (argc >= 5) {
    napi_valuetype callbacksType = napi_undefined;
    if (napi_typeof(env, args[4], &callbacksType) == napi_ok &&
        callbacksType == napi_object) {
      napi_value value = nullptr;
      if (napi_get_named_property(env, args[4], "resolve", &value) == napi_ok &&
          IsFunction(env, value)) {
        resolveFn = value;
        hasResolve = true;
      }
    }
  }

  if (g_probe_active.exchange(true)) {
    return ResolvePromise(env, deferred,
                          Err(env, "ALREADY_RUNNING", "delay probe is already running"));
  }
  if (hasResolve) {
    napi_threadsafe_function tsfn = nullptr;
    napi_status tsfnStatus =
        CreateCallbackTsfn(env, resolveFn, "hmclash_probe_resolve", ResolveCallJs, &tsfn);
    if (tsfnStatus != napi_ok) {
      g_probe_active.store(false);
      return ResolvePromise(env, deferred,
                            Err(env, "CALLBACK_REGISTER_FAILED",
                                "cannot register probe resolve callback"));
    }
    std::lock_guard<std::mutex> lock(g_mutex);
    g_probe_resolve_tsfn = tsfn;
  }

  auto *work = new ProbeWork();
  work->config = config;
  work->names = names;
  work->url = url;
  work->timeoutMs = timeoutMs;
  work->deferred = deferred;
  napi_value resourceName = nullptr;
  napi_create_string_utf8(env, "hmclash_probe_delays", NAPI_AUTO_LENGTH, &resourceName);
  napi_status status = napi_create_async_work(env, nullptr, resourceName, ProbeExecute,
                                              ProbeComplete, work, &work->work);
  if (status != napi_ok) {
    delete work;
    {
      std::lock_guard<std::mutex> lock(g_mutex);
      ReleaseTsfn(g_probe_resolve_tsfn);
    }
    g_probe_active.store(false);
    return ResolvePromise(env, deferred,
                          Err(env, "ASYNC_WORK_FAILED", "cannot queue delay probe"));
  }
  napi_queue_async_work(env, work->work);
  return promise;
}

napi_value Connections(napi_env env, napi_callback_info info) {
  std::vector<char> output(128 * 1024);
  output[0] = '\0';
  char error[kMaxErrorLen] = {0};
  int rc = hmclash_kernel_connections(output.data(), static_cast<int>(output.size()),
                                      error, static_cast<int>(sizeof(error)));
  if (rc != 0) {
    return Err(env, "CONNECTIONS_FAILED", error[0] != '\0' ? error : "connections query failed");
  }
  napi_value resultObject = Ok(env);
  napi_value resultsValue = nullptr;
  napi_create_string_utf8(env, output.data(), NAPI_AUTO_LENGTH, &resultsValue);
  napi_set_named_property(env, resultObject, "results", resultsValue);
  return resultObject;
}

napi_value Groups(napi_env env, napi_callback_info info) {
  std::vector<char> output(256 * 1024);
  output[0] = '\0';
  char error[kMaxErrorLen] = {0};
  int rc = hmclash_kernel_groups(output.data(), static_cast<int>(output.size()),
                                 error, static_cast<int>(sizeof(error)));
  if (rc != 0) {
    return Err(env, "GROUPS_FAILED", error[0] != '\0' ? error : "groups query failed");
  }
  napi_value resultObject = Ok(env);
  napi_value resultsValue = nullptr;
  napi_create_string_utf8(env, output.data(), NAPI_AUTO_LENGTH, &resultsValue);
  napi_set_named_property(env, resultObject, "results", resultsValue);
  return resultObject;
}

napi_value TrafficCollect(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1] = {nullptr};
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  uint64_t afterCursor = 0;
  if (argc >= 1) {
    napi_valuetype type = napi_undefined;
    int64_t value = 0;
    if (napi_typeof(env, args[0], &type) == napi_ok && type == napi_number &&
        napi_get_value_int64(env, args[0], &value) == napi_ok && value > 0) {
      afterCursor = static_cast<uint64_t>(value);
    }
  }
  std::vector<char> output(256 * 1024);
  char error[kMaxErrorLen] = {0};
  int rc = 1;
  for (int attempt = 0; attempt < 4; ++attempt) {
    output[0] = '\0';
    int needed = 0;
    rc = hmclash_kernel_traffic_collect(afterCursor, output.data(),
                                        static_cast<int>(output.size()), &needed, error,
                                        static_cast<int>(sizeof(error)));
    if (rc == 2 && needed > 0 && static_cast<size_t>(needed) > output.size()) {
      output.resize(static_cast<size_t>(needed) + 1);
      continue;
    }
    break;
  }
  if (rc != 0) {
    return Err(env, "TRAFFIC_COLLECT_FAILED",
               error[0] != '\0' ? error : "traffic collection failed");
  }
  napi_value resultObject = Ok(env);
  napi_value resultsValue = nullptr;
  napi_create_string_utf8(env, output.data(), NAPI_AUTO_LENGTH, &resultsValue);
  napi_set_named_property(env, resultObject, "results", resultsValue);
  return resultObject;
}

napi_value SetHomeDir(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1] = {nullptr};
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  std::string path;
  if (argc < 1 || !ReadString(env, args[0], path) || path.empty()) {
    return Err(env, "INVALID_ARGUMENT", "setHomeDir requires a non-empty path");
  }
  char error[kMaxErrorLen] = {0};
  int rc = hmclash_kernel_set_home_dir(path.c_str(), error, static_cast<int>(sizeof(error)));
  if (rc != 0) {
    return Err(env, "SET_HOME_DIR_FAILED", error[0] != '\0' ? error : "set home dir failed");
  }
  return Ok(env);
}

napi_value SetMode(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1] = {nullptr};
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  std::string mode;
  if (argc < 1 || !ReadString(env, args[0], mode) || mode.empty()) {
    return Err(env, "INVALID_ARGUMENT", "setMode requires a non-empty mode string");
  }
  char error[kMaxErrorLen] = {0};
  int rc = hmclash_kernel_set_mode(mode.c_str(), error, static_cast<int>(sizeof(error)));
  if (rc == 0) return Ok(env);
  return Err(env, "SET_MODE_FAILED", error[0] != '\0' ? error : "set mode failed");
}

napi_value Select(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2] = {nullptr, nullptr};
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  std::string group;
  std::string member;
  if (argc < 2 || !ReadString(env, args[0], group) || !ReadString(env, args[1], member)) {
    return Err(env, "INVALID_ARGUMENT", "select requires group and member strings");
  }
  if (group.empty() || member.empty()) {
    return Err(env, "INVALID_ARGUMENT", "select requires non-empty group and member");
  }
  char error[kMaxErrorLen] = {0};
  int rc = hmclash_kernel_select(group.c_str(), member.c_str(), error,
                                 static_cast<int>(sizeof(error)));
  if (rc == 0) return Ok(env);
  return Err(env, "SELECT_FAILED", error[0] != '\0' ? error : "select failed");
}

napi_value ProtectDone(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3] = {nullptr, nullptr, nullptr};
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  int32_t ticketId = 0;
  bool ok = false;
  std::string message;
  if (argc < 2 || !ReadInt32(env, args[0], ticketId) || !ReadBool(env, args[1], ok)) {
    return Err(env, "INVALID_ARGUMENT", "protectDone requires ticket and ok");
  }
  if (argc >= 3) ReadString(env, args[2], message);
  CompleteTicket(ticketId, ok, message, "");
  napi_value undefined = nullptr;
  napi_get_undefined(env, &undefined);
  return undefined;
}

napi_value ResolveDone(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value args[4] = {nullptr, nullptr, nullptr, nullptr};
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  int32_t ticketId = 0;
  bool ok = false;
  std::string addresses;
  std::string message;
  if (argc < 3 || !ReadInt32(env, args[0], ticketId) || !ReadBool(env, args[1], ok) ||
      !ReadString(env, args[2], addresses)) {
    return Err(env, "INVALID_ARGUMENT", "resolveDone requires ticket, ok and addresses");
  }
  if (argc >= 4) ReadString(env, args[3], message);
  CompleteTicket(ticketId, ok, message, addresses);
  napi_value undefined = nullptr;
  napi_get_undefined(env, &undefined);
  return undefined;
}

EXTERN_C_START
static napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor desc[] = {
      {"start", nullptr, Start, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"stop", nullptr, Stop, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"onTraffic", nullptr, SetTrafficCallback, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"state", nullptr, State, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"select", nullptr, Select, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"testDelay", nullptr, TestDelay, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"probeDelays", nullptr, ProbeDelays, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"connections", nullptr, Connections, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"groups", nullptr, Groups, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"trafficCollect", nullptr, TrafficCollect, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"setHomeDir", nullptr, SetHomeDir, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"setMode", nullptr, SetMode, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"protectDone", nullptr, ProtectDone, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"resolveDone", nullptr, ResolveDone, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(desc) / sizeof(desc[0]), desc);
  return exports;
}
EXTERN_C_END

static napi_module bridgeModule = {
    .nm_version = 1,
    .nm_flags = 0,
    .nm_filename = nullptr,
    .nm_register_func = Init,
    .nm_modname = "hmclash_napi",
    .nm_priv = nullptr,
    .reserved = {0},
};

extern "C" __attribute__((constructor)) void RegisterHmclashBridge(void) {
  napi_module_register(&bridgeModule);
}

}  // namespace
