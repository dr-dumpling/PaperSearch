export function jsonTextResponse(text) {
    return {
        content: [
            {
                type: "text",
                text,
            },
        ],
    };
}
//# sourceMappingURL=tools.js.map