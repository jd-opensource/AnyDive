# AnyDive for macOS · Apple silicon

[English](#en) · [简体中文](#zh)

[Preview 5 release](https://github.com/jd-opensource/AnyDive/releases/tag/macos-v0.1.0-preview.5) · [DMG](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg) · [SHA-256](https://github.com/jd-opensource/AnyDive/releases/download/macos-v0.1.0-preview.5/AnyDive-mac-arm64.dmg.sha256) · [Source](https://github.com/jd-opensource/AnyDive/tree/macos-v0.1.0-preview.5/anydive)

<a id="en"></a>

## Verify the installer

Download the DMG and its SHA-256 file from the same macOS release above. Keep their original names and put them in the same folder. Open Terminal in that folder and run the commands below.

<a id="zh"></a>

## 校验安装包

从上方同一个 macOS 发布版本下载 DMG 和 SHA-256 校验文件。保留原文件名，把两个文件放在同一个文件夹中，在该目录打开终端并执行以下命令。

```sh
shasum -a 256 -c AnyDive-mac-arm64.dmg.sha256 && hdiutil verify AnyDive-mac-arm64.dmg
```

The first check should print `AnyDive-mac-arm64.dmg: OK`. The second verifies the disk image. If either check fails, stop and download both files again from the [release](https://github.com/jd-opensource/AnyDive/releases/tag/macos-v0.1.0-preview.5).

第一项检查应显示 `AnyDive-mac-arm64.dmg: OK`，第二项检查磁盘映像的完整性。任一检查失败，请勿打开安装包，请从[发布页](https://github.com/jd-opensource/AnyDive/releases/tag/macos-v0.1.0-preview.5)重新下载两个文件。

## Install · 安装

After both checks pass, open the DMG and drag **AnyDive** into **Applications**. Preview 5 uses an ad hoc signature and has no Apple notarization. macOS may ask for permissions again after an update. See the [Mac setup guide](../../README.md#anydive-macos) for desktop and voice permissions.

两项检查通过后，打开 DMG，把 **AnyDive** 拖进「应用程序」。Preview 5 使用临时签名，尚未经过 Apple 公证。更新后 macOS 可能再次请求授权。桌面和语音权限设置见 [Mac 安装指南](../../README_zh.md#anydive-macos)。

## Build from source · 从源码构建

On an Apple silicon Mac with Node.js 24 and Xcode Command Line Tools, open the `anydive` directory in the [Preview 5 source tree](https://github.com/jd-opensource/AnyDive/tree/macos-v0.1.0-preview.5/anydive) and run the commands below.

在装有 Node.js 24 和 Xcode 命令行工具的 Apple 芯片 Mac 上，进入 [Preview 5 源码](https://github.com/jd-opensource/AnyDive/tree/macos-v0.1.0-preview.5/anydive)的 `anydive` 目录，运行以下命令。

```sh
npm ci
npm run dmg:mac
```
