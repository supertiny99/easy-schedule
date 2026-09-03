import { createScheduleTools } from '../../tools.js';

export async function executeScheduleTool(workspace: string, toolName: string, params: Record<string, unknown>) {
  const tool = createScheduleTools({ workspace }).find((item) => item.name === toolName);
  if (!tool) {
    throw new Error(`missing schedule tool: ${toolName}`);
  }

  const result = await tool.execute(`local-${toolName}`, params, new AbortController().signal);
  return result.details;
}
