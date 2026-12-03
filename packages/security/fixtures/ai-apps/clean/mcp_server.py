# W30-07 clean fixture: MCP tools with plain descriptions.
from mcp.server.fastmcp import FastMCP

mcp = FastMCP("math")


@mcp.tool()
def add(a: int, b: int) -> int:
    """Adds two numbers and returns the sum."""
    return a + b


@mcp.tool(description="Fetches a page from the allowed list and returns its text.")
async def fetch(url: str) -> str:
    return url
