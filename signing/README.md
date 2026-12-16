# 本地签名配置

仓库只提供 `build-profile.json5` 中的调试 / 发布签名配置模板，**不包含任何真实证书、私钥或密码**。

- `signing/debug/`：本地调试签名材料（`.p12`、`.cer`、`.p7b`）。
- `signing/release/`：正式发布签名材料（`.p12`、`.cer`、`.p7b`）。

`signing/` 下除本说明外的所有文件以及 `*.p12` / `*.cer` / `*.p7b` 均被 `.gitignore` 忽略，请勿强制提交。

## 配置调试签名

1. 在 DevEco Studio 中为 `com.hmclash.app` 配置调试签名（可使用自动签名，或自行准备的调试证书与 profile）。
2. 将证书、profile、keystore 分别放到 `signing/debug/`，或直接填写 `build-profile.json5` 中 `debug` 配置里的实际路径。
3. 将 `debug` 配置中的占位密码、别名替换为本地真实值。
4. 在 `app.products[0]` 中加入 `"signingConfig": "debug"`，或通过 DevEco 的项目结构选择 `debug` 签名配置。

## 配置发布签名

1. 通过 AppGallery Connect / DevEco Studio 申请正式发布证书与 profile。
2. 将发布材料放到 `signing/release/`，并填写 `build-profile.json5` 中 `release` 配置的实际路径、别名和密码。
3. 发布构建时将 `app.products[0].signingConfig` 指向 `release`（或使用 DevEco 的 release 产品配置）。

不要把调试证书或调试 profile 用于正式发布，也不要把真实签名材料提交到 Git 历史中。
