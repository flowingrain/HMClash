# 本地签名配置

仓库中的 `build-profile.json5` 只提供调试 / 发布签名配置模板，**不包含任何真实证书、私钥或密码**。要产出签名 HAP，需要把模板中的占位符改为本地真实签名。

- `signing/debug/`：本地调试签名材料（`.p12`、`.cer`、`.p7b`）。
- `signing/release/`：本地正式发布签名材料（`.p12`、`.cer`、`.p7b`）。

`signing/` 下除本说明外的所有文件，以及 `*.p12` / `*.p7b` / `*.cer` / `*.csr` / `*.jks` / `*.keystore` / `*.key`、`local.properties`、`build-profile.local.json5` 均被 `.gitignore` 忽略，请勿强制提交。

## 把模板改为真实签名（调试）

1. 在 DevEco Studio 中为 `com.hmclash.app` 配置调试签名（可使用自动签名，或自行准备的调试证书与 profile）。
2. 将证书、profile、keystore 分别放到 `signing/debug/`，或使用本机任意路径（例如 DevEco 自动签名生成的 `C:\Users\<用户名>\.ohos\config\...`）。
3. 将 `build-profile.json5` 中 `debug` 配置里的 `certpath`、`profile`、`storeFile`、`keyAlias`、`keyPassword`、`storePassword` 从占位符改为本地真实值。
4. 在 `app.products[0]` 中加入 `"signingConfig": "debug"`，或通过 DevEco 的项目结构选择 `debug` 签名配置。

## 把模板改为真实签名（发布）

1. 通过 AppGallery Connect / DevEco Studio 申请正式发布证书与 profile。
2. 将发布材料放到 `signing/release/`（或本机路径），并填写 `build-profile.json5` 中 `release` 配置的实际路径、别名和密码。
3. 发布构建时将 `app.products[0].signingConfig` 指向 `release`（或使用 DevEco 的 release 产品配置）。

## 注意

- 修改 `build-profile.json5` 后的真实签名路径/密码只用于本地构建，不要提交这些改动。
- 未替换模板占位符时 `npm run build:hap` 仍可构建，但产出的是 unsigned HAP。
- 不要把调试证书或调试 profile 用于正式发布，也不要把真实签名材料提交到 Git 历史中；调试 profile 绑定设备 UDID，换设备或证书过期需要重新签名。
