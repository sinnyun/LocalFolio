# @folio/base-material-forms-ui

提供 `ctx.folioMaterialForms` 的两个 React 组件：

- `DataManager({binding})`：物料选项和模板的增删改、批量删除、全局/项目复制，以及消费方提供的可选模板操作。
- `Form({fields,catalog,onChange,onCommit?,onSaveOption?,projectName?})`：标题、材质、工艺、尺寸、数量、备注和项目名的受控表单，包含快捷选项。

组件通过 `@folio/base-contract/material-forms` 的 props 和回调消费数据，不依赖任何工作区、页面或绘图软件，也不直接发起 RPC。输入变化只回传字段；是否写图由消费方决定。

依赖 `folioUi`。使用公共 UI kit 与 DSH 主题，不创建 Shadow DOM。不注册工作区。宿主通过 Cordis 注入 `folioMaterialForms` 使用，避免在工作区之间复制组件。
