// レイヤー名の確かめ。デザイナーがレイヤーパネルで見て分かる名前（役割の名前）になっているかを見る。
// 作るコマンドの結果に warnings として添えるのと、lint_design の両方で使う。

/** Figma が付ける既定の名前（"Frame 12" など） */
const DEFAULT_NAME = /^(Frame|Group|Rectangle|Ellipse|Line|Vector|Polygon|Star|Component|Section|Instance|Image|Text|Shape)( \d+)?$/i;

/** HTML のタグ名や、中身の分からない汎用の名前 */
const TAG_NAME = /^(div|span|p|a|main|aside|section|article|ul|ol|li|img|svg|icon|container|wrapper|box|inner|outer)$/i;

/** "h1: 見出し" "button: 保存" のようなタグの接頭辞 */
const TAG_PREFIX = /^(div|span|p|a|h[1-6]|main|aside|section|article|header|nav|footer|button|input|label|li|ul|ol|img|svg)\s*:/i;

/** 名前に問題があれば理由を返す。テキストは中身の文言が名前になるので見ない */
export function nameProblem(name: string, type: string): string | null {
  if (type === "TEXT") return null;
  const trimmed = name.trim();
  if (trimmed === "") return "名前が空です";
  if (DEFAULT_NAME.test(trimmed)) return `"${trimmed}" は Figma の既定の名前です`;
  if (TAG_NAME.test(trimmed)) return `"${trimmed}" は HTML のタグ名・汎用の名前です`;
  if (TAG_PREFIX.test(trimmed)) return `"${trimmed}" にタグの接頭辞が付いています`;
  return null;
}

const HINT = "役割で名前を付けてください（例: ヘッダー、保存ボタン、Button / Primary）";

/** 作ったノードの名前を確かめ、結果に添える注意書きを返す。name を渡されなかったときも注意する */
export function nameWarnings(node: { name: string; type: string }, given: unknown): string[] {
  if (typeof given !== "string" || given.trim() === "") {
    return node.type === "TEXT" ? [] : [`name がないので "${node.name}" になりました。${HINT}`];
  }
  const problem = nameProblem(node.name, node.type);
  return problem ? [`${problem}。${HINT}`] : [];
}
