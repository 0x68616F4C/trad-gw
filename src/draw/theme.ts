export type Theme = {
  paper: string; // 画布、标记底色
  ink: string; // 标题、读数、光标标签
  muted: string; // 坐标、辅助文字、停更的行情
  grid: string; // 网格和分隔线
  up: string; // 涨、买入、空头被平、在线
  down: string; // 跌、卖出、多头被平
  blue: string; // 第一条线、色带、选区、标记
  gold: string; // 第二条线、状态提醒
};
export const dark: Theme = {
  paper: "#10141c",
  ink: "#e9eef6",
  muted: "#939fb2",
  grid: "#212833",
  up: "#17bd95",
  down: "#f35469",
  blue: "#659fff",
  gold: "#f4b75e",
};
export const light: Theme = {
  paper: "#ffffff",
  ink: "#192232",
  muted: "#5b697d",
  grid: "#e9edf2",
  up: "#008c72",
  down: "#df364f",
  blue: "#2869db",
  gold: "#b57108",
};
const family = 'Arial, "PingFang SC", "Heiti SC", sans-serif';
export const font = { title: "bold 17px " + family, label: "13px " + family, axis: "12px " + family };
export const width = { hair: 1, line: 1.8, mid: 1.5 };
