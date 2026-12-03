<div align="center">
  <img src="docs/banner.png" alt="初雪 · 用指尖在雪地上写字" width="100%" />
</div>

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/tagline-dark.svg" />
    <img src="docs/tagline-light.svg" alt="浏览器里的一片雪地。伸出手，用指尖拨开薄雪，给惦记的人留几个字。" />
  </picture>
</div>

<div align="center">

手势 · 鼠标 · 触屏　｜　三个场景　｜　本机运行，可离线

</div>

---

## 马上开始

**方式一 · 双击启动**（需要 Node.js 20 或更高版本）

双击 `启动初雪.cmd`，浏览器会自动打开。选「用手写字」授权摄像头，或选「鼠标或触屏」直接写。启动之后可以断网。

<img src="docs/shot-entry.jpg" alt="初雪入口界面" width="100%" />

**方式二 · 单文件离线版**（不用安装任何东西）

把 [`离线版/初雪.html`](离线版/初雪.html) 这一个文件（约 26 MB）发给手机或平板，用浏览器打开就能写。三个场景、雪声和识别模型都嵌在这个文件里。

<img src="docs/shot-mobile.jpg" alt="手机上的初雪" width="260" />

更细的说明（各场景的雪、远近与笔宽、离线版在手机上的打开方式）见 [使用说明.md](使用说明.md)。

---

## 看见它

<div align="center">
  <img src="docs/demo-write.gif" alt="伸出一根手指，在雪地上写下「冬」和一颗心" width="100%" />
</div>

<div align="center"><sub>这是应用的实际录屏。摄像头输入是本地生成的测试回放，手部照片与自动化测试用的是同一份（<code>tests/fixtures/</code>），生成脚本见 <code>tests/prepare-demo-replay.py</code>；不是真人实拍。</sub></div>

### 三个场景，各有各的雪

| 庭院薄雪 | 林间积雪 | 雪覆车窗 |
| :---: | :---: | :---: |
| <img src="docs/shot-courtyard.jpg" alt="庭院薄雪" /> | <img src="docs/shot-forest.jpg" alt="林间积雪" /> | <img src="docs/shot-glass.jpg" alt="雪覆车窗" /> |
| 砖阶和海棠枝围出的空地，写过就露出水泥 | 雪厚，笔画留下阴影，沟底仍是雪 | 擦开的地方能看见车内 |

近看到 220%，能看到沟边碎雪的背光面和地面残留的薄雪。

<img src="docs/shot-closeup.jpg" alt="220% 近看" width="100%" />

### 下一场新雪

<div align="center">
  <img src="docs/demo-snow.gif" alt="新雪落下，盖住刚才写的字" width="100%" />
</div>

点「下一场新雪」，笔沟被慢慢填平，约三秒后可以重新写。三个场景各自保存笔迹和视距。

---

## 怎么写

<table>
<tr>
<td width="200">

<picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/gesture-point-dark.png" />
<img src="docs/gesture-point-light.png" alt="只伸出食指的手" width="170" />
</picture>

</td>
<td>

1. **伸手** — 把整只手放进镜头。
2. **落笔** — 其余四指自然收回，只伸出食指；移动食指尖，雪面上就留下笔画。
3. **提笔** — 弯回食指或张开手掌，就能换行。

手移出画面或两手交叠时会自动收笔。

</td>
</tr>
</table>

不用摄像头也行：鼠标按住左键拖动，触屏用一根手指拖动。摄像头权限被拒绝时会自动切到鼠标和触屏。

---

## 功能

| | |
| --- | --- |
| **三个场景** | 庭院薄雪、林间积雪、雪覆车窗，切换时各自保留笔迹和视距 |
| **下雪** | 「开始下雪」可以边下边写；「下一场新雪」把当前场景的字盖住 |
| **远近** | 72%–220%，鼠标滚轮围绕指针缩放 |
| **笔宽** | 3–12 毫米（模拟雪地上的尺寸），默认 6 毫米 |
| **声音** | 只在滑动时出现，停住就停；沿着已经露底的笔画再划一遍，摩擦声会减弱 |
| **输入** | 手势、鼠标、触屏随时切换；离开雪地或隐藏网页会释放摄像头 |
| **系统偏好** | 系统开启「减少动态效果」时，只显示落在雪面的变化 |

---

## 它和别的「雪地」不一样的地方

**画面不上传。** 手势识别模型、雪面模拟和声音全部在浏览器里运行，摄像头画面只在本机处理。测试时封锁了全部外部域名，页面没有任何外部请求。

**雪是真的在算。** 雪面以 0.75 毫米一格保存松雪厚度和压实程度（144 × 96 厘米的场地，共 1920 × 1280 格）。划开时两侧的雪脊、沟底残留的薄雪、露出的水泥，都由这一层高度数据算出来；新雪回填时每一格也在变。

**手不会整只消失。** 手部照片在独立线程里抠图，识别偶尔漏掉一两帧时沿用上一帧并淡出。

**声音有来处。** 划雪声来自一段真实的雪地摩擦录音，按笔速、扫动的雪量和位置控制响度与声像。

---

## 目录

```
app/        前端源码（雪面模拟、渲染、手势追踪、声音）
assets/     场景底图、雪粒与水泥材质、声音、识别模型
离线版/     单文件离线版
tests/      单元测试与浏览器回归
验证/       实测截图与原始记录
docs/       README 用的横幅、动效文字、截图与演示
```

```bash
npm ci                 # 只在需要重新构建时安装依赖
npm test               # 17 项单元测试
npm run build:offline  # 重新生成 离线版/初雪.html
```

---

## 验证

最近一轮手部识别实测（同一台电脑、同一段 30 帧回放、1280 × 720）：

| | 优化前 | 优化后 |
| --- | ---: | ---: |
| 帧率 | 24.9–25.9 | 27.3 |
| 识别耗时 p95 | 70.9 ms | 41.4 ms |
| 帧间隔 p95 | 72.5 ms | 44.3 ms |
| 最长卡顿 | 305 ms | 108 ms |
| 手在画面时缺照片 | 9 秒 4 次 | 9 秒 1 次 |

完整记录、复现步骤和现场边界见 [验证/实测说明.md](验证/实测说明.md)。

---

## 常见问题

**没有摄像头能玩吗？** 能。选「鼠标或触屏」，或者在手机上直接用手指写。

**要联网吗？** 不要。模型、场景和声音都随项目保存在本地；单文件离线版把它们都嵌进了一个 HTML。

**手机怎么用？** 把 `离线版/初雪.html` 传到手机，用浏览器打开。部分手机不允许本地文件申请摄像头，这时用触屏写，或者在手机上起一个本地网页服务再访问。

**为什么是「伸出食指」？** 现在的判定是食指伸直、其余四指收回、拇指不外张。拇指与食指相碰的捏合是早期版本的手势，相关记录保留在 `验证/历史/`。

**支持哪些浏览器？** 桌面 Chrome 实测；安卓 Chrome 模拟器测过触屏写字。Safari、Firefox 和 iOS 真机尚未验证。

---

## 素材与许可

- 场景底图由 ImageGen 生成；雪粒与水泥材质来自 Poly Haven（CC0）；划雪声来自 Freesound（CC0）
- 手部追踪使用 Google MediaPipe Hand Landmarker 与 Tasks Vision（Apache-2.0），模型与运行库随项目保存在本地
- 测试与演示录屏用的手部照片来自 Sign Language Digits Dataset（Apache-2.0）
- `assets/sound/` 里另有四个早期录音，运行时和离线版都不加载；其中 `fall.mp3` 为 CC BY 4.0，署名与链接见 [assets/来源.txt](assets/来源.txt)

本项目以 **AGPL-3.0** 发布，详见 [LICENSE](LICENSE)。自己使用不受限制；修改后重新分发，或把修改后的版本做成网络服务让别人使用时，都需要同样以 AGPL-3.0 公开源码。

---

## 如果它让你想起了某个人

<div align="center">

一颗星就够了，它会让更多想在雪地上写字的人找到这里。

[![给初雪一颗星](docs/star.svg)](https://github.com/Marways7/first-snow/stargazers)

![访客计数](https://count.getloli.com/@marways7-first-snow?theme=moebooru&padding=6&darkmode=auto)

<a href="https://star-history.com/#Marways7/first-snow&amp;Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Marways7/first-snow&amp;type=Date&amp;theme=dark" />
    <img src="https://api.star-history.com/svg?repos=Marways7/first-snow&amp;type=Date" alt="星标增长趋势" />
  </picture>
</a>

<sub>访客计数来自 Moe Counter，星标趋势图来自 Star History，都是第三方服务，加载时会向它们发出请求；应用本身不联网。</sub>

</div>
