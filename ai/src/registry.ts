export interface RegistryTool {
  readonly name: string;
  readonly permission: 'read' | 'calculate' | 'apply';
  readonly validateInput: (input: unknown) => boolean;
  readonly validateOutput: (output: unknown) => boolean;
  readonly execute: (input: unknown) => Promise<unknown>;
}
export function createToolRegistry() {
  const tools = new Map<string, RegistryTool>();
  return {
    register(tool: RegistryTool) {
      if (!tool.name.trim() || tools.has(tool.name)) throw Error('Duplicate or empty tool name');
      tools.set(tool.name, tool);
    },
    list: () => [...tools.values()].map(({name, permission}) => ({name, permission})),
    async invoke(name: string, input: unknown, permissions: ReadonlySet<RegistryTool['permission']>) {
      const tool = tools.get(name);
      if (!tool || !permissions.has(tool.permission)) throw Error('Tool not registered or permission denied');
      if (!tool.validateInput(input)) throw Error('Invalid tool input');
      const output = await tool.execute(input);
      if (!permissions.has(tool.permission) || !tool.validateOutput(output)) throw Error('Invalid tool output or permission revoked');
      return output;
    },
  };
}
