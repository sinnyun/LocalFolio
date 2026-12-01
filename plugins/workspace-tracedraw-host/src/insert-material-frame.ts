import { MaterialFieldsSchema, formatMaterialSpec } from '@folio/base-contract/material-forms'
import type { MaterialFields } from '@folio/base-contract/materials'

export const MATERIAL_FRAME_GROUP_NAME = 'LF_MATERIAL_FRAME'

export function buildMaterialFrameScript(input: MaterialFields, number = '01', options?: {readonly groupName?: string; readonly replaceExisting?: boolean}): string {
  const fields = MaterialFieldsSchema.parse(input)
  const title = fields.title.trim() || '物料'
  const spec = formatMaterialSpec(fields) || '待填写物料信息'
  const project = fields.showProjectName ? fields.projectNameOverride.trim() : ''
  const name = options?.groupName ?? MATERIAL_FRAME_GROUP_NAME
  return `if (!ActiveDocument) throw new Error('请先在 TraceDraw 中打开图稿');
if (!ActiveLayer) throw new Error('没有可写的活动图层');
const items = [];
const oldGroups = [];
${options?.replaceExisting ? `ActivePage.Shapes.All.forEach(s => { if(s.Name === ${JSON.stringify(name)} && s.Type === 'Group') oldGroups.push(s); });` : ''}
function rect(x,y,w,h,fill) {
  const s = ActiveLayer.CreateRectangle(x,y,w,h);
  if (fill) s.Fill.ApplyUniformFill(Color.RGB(238,244,253)); else s.Fill.ApplyNoFill();
  s.Outline.SetProperties(0.25, Color.RGB(148,163,184)); items.push(s); return s;
}
function text(x,y,value,size) {
  const s = ActiveLayer.CreateArtisticText(x,y,value,'Microsoft YaHei',size);
  s.Fill.ApplyUniformFill(Color.RGB(15,23,42)); items.push(s); return s;
}
function paragraph(x,y,w,h,value,size) {
  const s = ActiveLayer.CreateParagraphText(x,y,w,h,value,'Microsoft YaHei',size);
  s.Fill.ApplyUniformFill(Color.RGB(15,23,42)); items.push(s); return s;
}
rect(0,0,420,297,false).Name = 'LF_A3_FRAME';
rect(5,274,410,18,true).Name = 'LF_MATERIAL_BAND';
text(9,281,${JSON.stringify(number)},12).Name = 'LF_PAGE_NUMBER';
paragraph(25,279,150,11,${JSON.stringify(title)},16).Name = 'LF_PAGE_TITLE';
${project ? `text(25,276,${JSON.stringify(project)},9).Name = 'LF_PROJECT_NAME';` : ''}
paragraph(180,276,230,14,${JSON.stringify(spec)},11).Name = 'LF_MATERIAL_SPEC';
items[0].CreateSelection();
for (let i=1;i<items.length;i++) items[i].AddToSelection();
const group = ActiveSelection.Group();
group.Name = ${JSON.stringify(name)};
for (const old of oldGroups) old.Delete();
group.CreateSelection();
print(JSON.stringify({name:group.Name,widthMm:420,heightMm:297}));`
}
