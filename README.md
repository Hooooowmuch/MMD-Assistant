# MMD-Assistant

一个基于 Web 的智能化 MMD（MikuMikuDance）动画生成与预览系统。通过自然语言提示词驱动 AI 生成 MMD 动作脚本，并实时在浏览器中渲染 PMX 模型动画。

## ✨ 核心功能

- 🤖 **AI 驱动的动作生成**：通过 OpenRouter API 调用大语言模型，根据自然语言描述生成标准化的 MPL 动作脚本
- 🎮 **实时 3D 预览**：基于 Three.js 的 WebGL 渲染引擎，支持 PMX/PMD 模型的实时加载与动画播放
- 🦴 **智能骨骼映射**：自动识别不同 PMX 模型的骨骼命名规范，建立与标准 MPL 骨骼名称的智能映射关系
- 📦 **VMD 导出**：将生成的 MPL 脚本转换为标准 VMD 格式，可在桌面版 MMD 软件中使用
- 🛡️ **降级容错机制**：当 AI 生成失败时，自动切换至本地算法生成的保底动作

## 🚀 快速开始

### 前置要求

- Node.js 18+ 
- npm 或 yarn

### 安装

```bash
# 克隆仓库
git clone <your-repo-url>
cd MMD-Assistant

# 安装依赖
npm install

# 启动开发服务器
npm run dev