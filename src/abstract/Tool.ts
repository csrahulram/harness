// What a tool is, and what it is allowed to hand back.
//
// A tool runs on the server, inside this process, with whatever the model
// decided to pass it. Treat every argument as untrusted: the model may have
// been talked into the call by the person typing.

export type Schema = {
    type: "object";
    properties: Record<string, { type: string; description: string; enum?: string[] }>;
    required?: string[];
};

// Who the call is for. A tool never gets the agent's secrets, only its identity.
export type ToolContext = {
    user: string;
    signedIn: boolean;
    agent: string;
    session: string;
    // How many messages deep the conversation is. A tool that must wait for
    // the person to reply can check that this has moved on.
    turn: number;
};

// `text` goes back to the model. `client` does not: it is an instruction for
// the browser, which is how a tool asks for something the model must never
// see, such as a password.
export type ToolResult = {
    text: string;
    client?: { action: string } & Record<string, unknown>;
};

export type Tool = {
    name: string;
    description: string;
    parameters: Schema;
    run(args: Record<string, any>, context: ToolContext): Promise<ToolResult>;
};

// The shape ollama and the openai-style apis both expect
export function describe(tool: Tool) {
    return {
        type: "function",
        function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
        },
    };
}
