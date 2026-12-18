// 注釈（Dev Mode の annotation）と FigJam のコネクタ。

import { getNode, getSceneNode, invalid, PluginError, toPlain } from "../lib/util.ts";
import type { CommandContext, Handler } from "./types.ts";

type Params = Record<string, unknown>;
type Annotatable = SceneNode & { annotations: ReadonlyArray<Annotation> };

function asAnnotatable(node: BaseNode): Annotatable {
  if (!("annotations" in node)) throw new PluginError(`このノード（${node.type}）には注釈を付けられません`, "INVALID_PARAMS");
  return node as Annotatable;
}

function buildAnnotation(params: Params): Annotation {
  const annotation: Record<string, unknown> = {};
  if (typeof params.labelMarkdown === "string") annotation.labelMarkdown = params.labelMarkdown;
  else if (typeof params.label === "string") annotation.label = params.label;
  if (typeof params.categoryId === "string" && params.categoryId) annotation.categoryId = params.categoryId;
  if (Array.isArray(params.properties) && params.properties.length) annotation.properties = params.properties;
  if (!annotation.labelMarkdown && !annotation.label && !annotation.properties) invalid("labelMarkdown（または properties）を指定してください");
  return annotation as unknown as Annotation;
}

/** 読み出した注釈は label と labelMarkdown の両方を持つことがあり、そのまま書き戻すと弾かれるので片方にする */
function cleanAnnotation(annotation: Annotation): Annotation {
  const clean: Record<string, unknown> = {};
  if (annotation.labelMarkdown) clean.labelMarkdown = annotation.labelMarkdown;
  else if (annotation.label) clean.label = annotation.label;
  if (annotation.categoryId) clean.categoryId = annotation.categoryId;
  if (annotation.properties && annotation.properties.length) clean.properties = annotation.properties.map((p) => ({ type: p.type }));
  return clean as unknown as Annotation;
}

/**
 * 注釈を付ける。既定は「追加」で、既存の注釈は消さない。
 * mode: "replace" で全部置き換え、annotationIndex で n 番目だけ更新。
 */
async function setAnnotation(params: Params) {
  const node = asAnnotatable(await getSceneNode(params.nodeId));
  const annotation = buildAnnotation(params);
  const current = node.annotations.map(cleanAnnotation);
  if (typeof params.annotationIndex === "number") {
    if (!current[params.annotationIndex]) invalid(`annotationIndex ${params.annotationIndex} の注釈はありません（${current.length} 件）`);
    current[params.annotationIndex] = annotation;
    node.annotations = current;
  } else if (params.mode === "replace") {
    node.annotations = [annotation];
  } else {
    node.annotations = [...current, annotation];
  }
  return { success: true, nodeId: node.id, name: node.name, annotations: toPlain(node.annotations) };
}

async function clearAnnotations(params: Params) {
  const node = asAnnotatable(await getSceneNode(params.nodeId));
  const removed = node.annotations.length;
  node.annotations = [];
  return { success: true, nodeId: node.id, removed };
}

async function setMultipleAnnotations(params: Params, ctx: CommandContext) {
  const list = params.annotations;
  if (!Array.isArray(list) || list.length === 0) invalid("annotations に [{ nodeId, labelMarkdown, categoryId? }] を渡してください");
  const results = [];
  let ok = 0;
  for (let i = 0; i < list.length; i++) {
    const item = list[i] as Params;
    try {
      await setAnnotation({ mode: params.mode, ...item });
      results.push({ success: true, nodeId: item.nodeId });
      ok++;
    } catch (error) {
      results.push({ success: false, nodeId: item.nodeId, error: error instanceof Error ? error.message : String(error) });
    }
    if ((i + 1) % 20 === 0) ctx.progress({ message: `注釈 ${i + 1}/${list.length}`, processed: i + 1, total: list.length });
  }
  return { success: ok > 0, annotationsApplied: ok, annotationsFailed: list.length - ok, totalAnnotations: list.length, results };
}

async function setDefaultConnector(params: Params) {
  if (params.connectorId) {
    const node = await getNode(params.connectorId);
    if (node.type !== "CONNECTOR") invalid(`コネクタではありません: ${node.id} (${node.type})`);
    await figma.clientStorage.setAsync("defaultConnectorId", node.id);
    return { success: true, connectorId: node.id, message: `Default connector set to: ${node.id}` };
  }
  const stored = await figma.clientStorage.getAsync("defaultConnectorId");
  if (typeof stored === "string") {
    const node = await figma.getNodeByIdAsync(stored);
    if (node?.type === "CONNECTOR") return { success: true, connectorId: stored, exists: true };
  }
  const found = figma.currentPage.findAllWithCriteria({ types: ["CONNECTOR"] })[0];
  if (!found) {
    throw new PluginError("このページにコネクタがありません。FigJam でコネクタを 1 本作ってから呼ぶか、connectorId を指定してください", "NOT_FOUND");
  }
  await figma.clientStorage.setAsync("defaultConnectorId", found.id);
  return { success: true, connectorId: found.id, autoSelected: true };
}

async function createConnections(params: Params, ctx: CommandContext) {
  const connections = params.connections;
  if (!Array.isArray(connections) || connections.length === 0) invalid("connections に [{ startNodeId, endNodeId, text? }] を渡してください");
  const stored = await figma.clientStorage.getAsync("defaultConnectorId");
  const template = typeof stored === "string" ? await figma.getNodeByIdAsync(stored) : null;
  const results = [];
  for (let i = 0; i < connections.length; i++) {
    const { startNodeId, endNodeId, text } = connections[i] as { startNodeId: string; endNodeId: string; text?: string };
    try {
      const [start, end] = await Promise.all([getSceneNode(startNodeId), getSceneNode(endNodeId)]);
      let connector: ConnectorNode;
      if (template?.type === "CONNECTOR") connector = template.clone();
      else if (figma.editorType === "figjam") connector = figma.createConnector();
      else throw new PluginError("Figma デザインでは、先に set_default_connector でコネクタを指定してください", "INVALID_PARAMS");
      connector.connectorStart = { endpointNodeId: start.id, magnet: "AUTO" };
      connector.connectorEnd = { endpointNodeId: end.id, magnet: "AUTO" };
      connector.name = `Connector/${start.name}→${end.name}`;
      if (text) {
        const font = connector.text.fontName;
        await figma.loadFontAsync(font === figma.mixed ? { family: "Inter", style: "Medium" } : font);
        connector.text.characters = text;
      }
      results.push({ id: connector.id, startNodeId, endNodeId, text: text ?? "" });
    } catch (error) {
      results.push({ error: error instanceof Error ? error.message : String(error), startNodeId, endNodeId });
    }
    ctx.progress({ message: `コネクタ ${i + 1}/${connections.length}`, processed: i + 1, total: connections.length });
  }
  return { success: results.some((r) => !("error" in r)), count: results.length, connections: results };
}

export const annotateCommands: Record<string, Handler> = {
  set_annotation: setAnnotation,
  clear_annotations: clearAnnotations,
  set_multiple_annotations: setMultipleAnnotations,
  set_default_connector: setDefaultConnector,
  create_connections: createConnections,
};
