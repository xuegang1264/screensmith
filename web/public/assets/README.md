# 大屏内置素材

素材按风格套装存放在 `collections/<套装目录名>/` 中，套装内再按用途分类，避免不同大屏的资源混用。

## 当前套装

| 套装目录 | 风格 | 资源 |
| --- | --- | --- |
| [`collections/agriculture-teal/`](collections/agriculture-teal/README.md) | 农业青绿科技风 | 28 张原图、逐图描述、JSON 目录与编号预览图 |
| [`collections/mushroom-blue/`](collections/mushroom-blue/README.md) | 智慧菌菇种植蓝色科技风 | 33 张原图（含补充切图）、逐图描述、JSON 目录与编号预览图 |

农业套装入口：

- [图片描述、用途与原文件名对照](collections/agriculture-teal/README.md)
- [素材目录 manifest.json](collections/agriculture-teal/manifest.json)
- [素材总览图](collections/agriculture-teal/preview.png)

## 套装内部结构

```text
collections/agriculture-teal/
├── backgrounds/          整屏及场景背景
├── title-backgrounds/    主标题、模块标题背景
├── module-backgrounds/   模块和指标卡底板
├── borders/              装饰边框（本套装暂为空）
├── decorations/
│   ├── chart-overlays/   图表圆环等装饰
│   └── lines/            分隔线、底部装饰
├── icons/
│   ├── business/         业务入口和指标图标
│   └── status/           天气、时间图标
├── manifest.json         素材目录及描述
├── README.md             人可阅读的素材说明
└── preview.png           编号总览图
```

添加其他风格时，在 `collections/` 下新建平级套装目录，例如 `city-blue/` 或 `business-light/`。套装内只创建实际需要的分类。实景照片放入 `photos/`；图标可按需细分为 `business/`、`environment/`、`equipment/`、`status/` 和 `ui/`。菌菇套装的分类见[套装说明](collections/mushroom-blue/README.md)。

`manifest.json` 中每张图片的 `path` 相对于所属套装目录，`url` 是域名根路径部署时的静态访问地址。例如农业场景图对应 `/assets/collections/agriculture-teal/backgrounds/agricultural-service-center-scene.png`。子路径部署时应通过应用基础路径拼接 URL。

文件名建议使用小写英文、数字和短横线。素材 ID 应保持稳定，调整目录时同步更新访问地址和文档链接。

左侧图片菜单已接入以上两套素材，支持切换套装、按用途筛选、搜索、查看大图和复制图片地址。复制按钮提供完整 HTTP(S) 地址，可粘贴到组件背景或轮播图配置中；现有图片设置字段对相对地址及 SVG 的支持仍需后续适配。目录中的 `.gitkeep` 用于让 Git 保留空目录。
