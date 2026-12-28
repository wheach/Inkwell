# Inkwell

开源、极致轻量的类 Typora 所见即所得 Markdown 编辑器，基于 **Tauri v2 (Rust) + TypeScript + React + ProseMirror + KaTeX** 构建。

## 核心特性（v0.1 MVP）

- **纯所见即所得（WYSIWYG）**：完整支持 CommonMark + GFM（标题、列表、交互任务清单、引用、代码块高亮、可视化表格），支持 `Ctrl + /` 一键切换源码模式。
- **数学公式实时渲染（KaTeX）**：支持行内 `$...$` 与块级 `$$...$$` 公式，点击公式进入源码编辑态并实时预览渲染效果，语法错误优雅提示。
- **本地图片无缝导入与归档**：支持剪贴板截图粘贴、拖拽图片文件、文件选择器导入；自动复制到 `./assets/` 或 `./${filename}.assets/` 并插入相对路径；未保存草稿中的临时图片将在首次保存时自动迁移。
- **外部链接安全跳转**：`Ctrl + 点击`（macOS 为 `Cmd + 点击`）调用系统默认浏览器打开 `http/https/mailto` 链接；普通单击弹出编辑气泡；严格拦截不安全协议。
- **多标签页与侧边栏工作区**：顶部多标签页、可折叠侧边栏（文件夹树 + 实时大纲 TOC）、原子保存防丢稿、磁盘外部修改提醒、文内查找替换、亮暗双主题、导出 HTML 与 PDF。

## 快速开始

### 1. 仅前端浏览器预览开发（无需 Rust）
```bash
npm install
npm run dev
```

### 2. 运行桌面原生应用（Tauri v2）
前置依赖：
- Node.js >= 20
- Rust Toolchain（可通过 `winget install Rustlang.Rustup` 安装）
- Windows MSVC C++ Build Tools & Edge WebView2

```bash
npm install
npm run tauri dev
```

### 3. 测试与构建
```bash
npm test         # 运行单元测试
npm run build    # TypeScript 类型检查 + Vite 生产打包
npm run tauri build  # 构建桌面安装包（目标体积 <= 10MB）
```
