// プラグインのコマンドのうち、ファイルを書き換えないもの。
// プラグインの「読み取り専用モード」と、MCP ツールの readOnlyHint の両方がこの一覧を見る。
export const READ_ONLY_COMMANDS = [
  "ping",
  "get_document_info",
  "get_selection",
  "read_my_design",
  "get_node_info",
  "get_nodes_info",
  "get_node_raw",
  "get_node_css",
  "find_nodes",
  "scan_text_nodes",
  "scan_nodes_by_types",
  "get_styles",
  "get_variables",
  "get_local_components",
  "get_instance_overrides",
  "get_annotations",
  "get_reactions",
  "export_node_as_image",
  "get_fonts",
  "lint_design",
  "set_focus",
  "set_selections",
  "set_current_page",
  "notify",
] as const;

const readOnly = new Set<string>(READ_ONLY_COMMANDS);

export function isReadOnlyCommand(command: string): boolean {
  return readOnly.has(command);
}
