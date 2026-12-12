import type { ToolDefinition, ToolResult } from "@fit-analyzer/shared";

export type ToolHandlerContext = {
	userId: string;
	threadId?: string;
};

export type ToolHandler = (
	args: Record<string, unknown>,
	context: ToolHandlerContext,
) => Promise<ToolResult>;

export interface ToolEntry {
	definition: ToolDefinition;
	handler: ToolHandler;
}

export function toolError(name: string, error: string): ToolResult {
	return { id: "", name, content: "", display: null, error };
}

const tools = new Map<string, ToolEntry>();

export function registerTool(
	definition: ToolDefinition,
	handler: ToolHandler,
): void {
	tools.set(definition.name, { definition, handler });
}

export function getToolDefinitions(): ToolDefinition[] {
	return Array.from(tools.values()).map((t) => t.definition);
}

export function getTool(name: string): ToolEntry | undefined {
	return tools.get(name);
}

export async function executeTool(
	name: string,
	args: Record<string, unknown>,
	context: ToolHandlerContext,
): Promise<ToolResult> {
	const tool = tools.get(name);
	if (!tool) return toolError(name, `Unknown tool: ${name}`);
	try {
		const result = await tool.handler(args, context);
		return result;
	} catch (error) {
		return toolError(
			name,
			error instanceof Error ? error.message : String(error),
		);
	}
}
