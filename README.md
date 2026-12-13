# Hydro Contest Better

[![GitHub Release](https://img.shields.io/github/v/release/Albert-Li-Sz/Hydro-Contest-Better?label=release)](https://github.com/Albert-Li-Sz/Hydro-Contest-Better/releases/tag/v1.5.1)
[自研代码与第三方许可](NOTICE)

Hydro OJ 的 ACM 办赛插件。工作人员可以在 Hydro 内配置赛制与奖项、运行答疑和气球配送、录制选手机位、向大屏和 OBS 播出比赛。赛后可滚榜并导出成绩。

[快速安装](#快速安装) · [比赛操作手册](https://albert-li-sz.github.io/Hydro-Contest-Better/) · [STUN 部署教程](https://albert-li-sz.github.io/Hydro-Contest-Better/#stun) · [媒体机安装教程](https://albert-li-sz.github.io/Hydro-Contest-Better/media-worker.html) · [版本下载](https://github.com/Albert-Li-Sz/Hydro-Contest-Better/releases/tag/v1.5.1)

**v1.5.1** Live 赛况总览支持多题分页，预览与 OBS 同步翻页。修复最近通过列表溢出、导播台重连后状态滞后和侧边栏跳动，调整大屏画面选择与设备管理入口。[本版更新](docs/releases/v1.5.1.md)

## 办赛功能

- **名单与校徽**　系统管理员可导入 Onsite Toolkit JSON 名单、为队伍报名比赛、编辑座位与 IP，在校徽库维护学校名称、别名和图片。[Onsite 名单管理](docs/usage.md#onsite-名单管理) · [学校校徽](docs/usage.md#学校-logo)
- **赛前准备与交题**　批量粘贴座位/IP，按比赛核对缺失机位，允许选手在指定网段自行登记。管理员可用本机 CSV/TSV 打印 A4 密码条。选手在已绑定的比赛机运行 `submit a.cpp`、`submit status` 或 `submit print a.cpp`。[座位与 IP](docs/usage.md#座位与-ip) · [选手命令行](docs/usage.md#选手命令行-submit)
- **榜单与奖项**　在工作台直接填写金、银、铜牌和冠军、亚军、季军奖杯的数量。下方有「并列同奖」「冠亚季军奖杯」「一血奖」「打星参与一血奖」四个开关。奖牌与奖杯采用不同并列规则时，第一个开关显示半选。「榜单规则与奖项」可细调比例、打星获牌资格和各分榜奖项。[奖项规则](docs/usage.md#规则)
- **观赛与赛制**　CCPC 题号可按队数和比例中较小的门槛公开，赛后可预约自动解封。观众可切换女队榜、用正则置顶队伍或回放指定时点。[CCPC 新榜单模式](docs/usage.md#ccpc-新榜单模式)
- **答疑与裁判**　管理员和按题委派的答疑员可用 Markdown 编写回复及随附的公开公告。裁判台采用 Hydro 的表单和记录表格，从侧栏切换暂缓公布、人工改判和操作记录。[答疑与公告](docs/usage.md#答疑台) · [裁判操作](docs/usage.md#裁判操作)
- **现场与直播**　气球台可按队伍和题目定位待送气球。导播可识别和刷新在线 OBS 浏览器来源，也可为每队榜单行开启提交时间轴。[直播操作](docs/usage.md#直播)
- **滚榜与颁奖**　主持页与观众大屏可切换原版 2D、CCPCOJ 一代和 CCPCOJ 二代，共用揭晓步骤和颁奖进度。可为每场比赛设置开场照片。主持页可打印按揭晓顺序排列的颁奖台本。[赛后滚榜](docs/usage.md#resolver-滚榜)

## 快速安装

v1.2.0 取消了颁奖幻灯片和诚信复核，原页面和导出入口一并移除。赛后仍可在滚榜主持端打印颁奖台本，在「成绩快照与导出」下载获奖名单。[赛后滚榜](docs/usage.md#resolver-滚榜) · [成绩与导出](docs/usage.md#成绩与导出)

**从带获奖证书功能的早期版本升级**　升级后首次启动 Hydro 时，插件会永久清除历届比赛的证书配置、签发记录和上传素材。旧领取链接和验真二维码随之失效。需要留档时，请在升级前备份证书数据。[备份范围](docs/usage.md#升级前备份证书数据)

需要 Hydro 5.x 和 Node.js 22 或更高版本。用运行 Hydro 的系统账号下载并校验 v1.5.1 安装包。使用自定义 profile、容器或其他进程管理器时，请按部署方式选择安装步骤。[安装与升级图解](https://albert-li-sz.github.io/Hydro-Contest-Better/#install)

```sh
release=https://github.com/Albert-Li-Sz/Hydro-Contest-Better/releases/download/v1.5.1
package=hydro-scoreboard-xcpcio-plus-1.5.1.tgz
mkdir -p hydro-contest-1.5.1 && cd hydro-contest-1.5.1
curl -fLO "$release/$package" && curl -fLO "$release/$package.sha256"
sha256sum -c "$package.sha256" && tar -xzf "$package"
```

首次安装运行 `bash package/install.sh install`。升级已有插件运行 `bash package/install.sh upgrade`。默认安装在 `$HOME/.hydro/addons/hydro-scoreboard-xcpcio-plus`，脚本会备份旧版本并重启 PM2 的 `hydrooj` 服务。

## 配置第一场比赛

1. 用比赛所有者或具备「编辑比赛」权限的账号打开一场 ACM 比赛，从右侧菜单进入 **比赛配置与工作台**。
2. 在 **赛制与计分** 选择 Hydro、ICPC 区域赛或 CCPC，核对同分规则和解封条件。在 **榜单与奖项** 分配名额，在 **公开与访问** 设置榜单、画面和视频的可见范围。
3. 打开 **赛事总览**，按赛前、赛中、赛后检查项核对本场状态。答疑和评测在 **裁判工作**，投屏在 **大屏管理**，OBS 在 **直播与录制**。
4. 赛后从 **成绩与颁奖** 下载 [CDP 滚榜包](docs/usage.md#cdp-滚榜包)，也可在成绩页选定快照、分榜后导出。包内含封榜后的真实判定，请仅交给滚榜工作人员。[图文操作指南](https://albert-li-sz.github.io/Hydro-Contest-Better/#configuration)

| 要做的事 | 教程 |
| --- | --- |
| 赛前导入座位、签到和分配答疑员 | [机位签到](https://albert-li-sz.github.io/Hydro-Contest-Better/#presence) · [答疑与公告](https://albert-li-sz.github.io/Hydro-Contest-Better/#clarifications) |
| 送气球、打小票或打印选手代码 | [气球配送](https://albert-li-sz.github.io/Hydro-Contest-Better/#balloons) · [比赛打印](https://albert-li-sz.github.io/Hydro-Contest-Better/#print) |
| 投屏、直播、录制屏幕和摄像头 | [大屏](https://albert-li-sz.github.io/Hydro-Contest-Better/#screens) · [导播与 OBS](https://albert-li-sz.github.io/Hydro-Contest-Better/#broadcast) · [双路留档](https://albert-li-sz.github.io/Hydro-Contest-Better/media-worker.html#screen-archive) |
| 连接媒体机并制作反应视频 | [Docker Compose 安装](https://albert-li-sz.github.io/Hydro-Contest-Better/media-worker.html#install) · [首条成品](https://albert-li-sz.github.io/Hydro-Contest-Better/media-worker.html#render) |
| 裁判改判、登记补时或暂缓公布结果 | [裁判操作](https://albert-li-sz.github.io/Hydro-Contest-Better/#jury) |
| 制作颁奖台本 | [赛后滚榜](https://albert-li-sz.github.io/Hydro-Contest-Better/#resolver) |
| 比较成绩快照、导出获奖名单或对接 CCS | [赛后滚榜](https://albert-li-sz.github.io/Hydro-Contest-Better/#resolver) · [成绩与导出](https://albert-li-sz.github.io/Hydro-Contest-Better/#results) · [CCS API](https://albert-li-sz.github.io/Hydro-Contest-Better/#integration) |

媒体机是可选组件。在 **直播与录制 → 媒体机连接** 创建连接，将复制的 `HYDRO_MEDIA_CONNECTION` 写入媒体机的 `.env`，再用 Docker Compose 启动。插件 v1.5.1 配用媒体机镜像 `ghcr.io/albert-li-sz/reactions-generator-hydro:1.4.3`，支持 Linux amd64 和 arm64。已运行 v1.4.3 的媒体机可继续使用原镜像和连接码。[Compose 配置](https://albert-li-sz.github.io/Hydro-Contest-Better/media-worker.compose.yaml)

## 开发与许可

构建两个客户端需要 Go 1.22 或更高版本。使用项目声明的 pnpm 版本执行 `pnpm install --frozen-lockfile`、`pnpm build:print-client`、`pnpm build:submit-client` 和 `pnpm build`。`pnpm preview` 启动演示比赛，`pnpm test`、`pnpm typecheck` 和 `pnpm test:ui` 分别验证业务逻辑、Hydro API 和浏览器交互。[验证记录](docs/verification.md)

本项目自研代码采用 MIT 许可证。第三方集成组件、字体、标识及参考素材分别保留各自原有许可与权利归属，不适用本项目的 MIT 许可：

- **Hydro 适配与第三方开源组件**　XCPCIO、Resolver-Web、ICPC Live、reactions-generator、fix-webm-duration 均保留各自上游许可。早期源自 Hydro `scoreboard-xcpcio` 的集成代码保留其来源声明。
- **滚榜与大屏**　源自 ICPC Tools 的滚榜引擎及移植画面适用 ICPC Software License。商业或创收用途须取得 ICPC Foundation 的书面许可，基金会可书面撤销授权。使用者须公开源码，并在分发版本中附上许可。Resolver-Web 保留 Apache-2.0 与原 MIT 声明。Contest Heros 使用 GUST 字体许可，Noto Sans SC 使用 SIL OFL 1.1。

[项目许可证（MIT）](LICENSE) · [第三方与合规声明](NOTICE) · [许可证目录](licenses/)
