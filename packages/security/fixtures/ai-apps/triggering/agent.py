# W30-07 triggering fixture: agents with every tool and no prompt.
from claude_agent_sdk import ClaudeAgentOptions
from langchain_experimental.agents import create_pandas_dataframe_agent
from langchain_community.agent_toolkits.openapi.toolkit import OpenAPIToolkit

# ruleid: bpm-ai-agent-permissions-bypassed-py
options = ClaudeAgentOptions(permission_mode="bypassPermissions")


def build(llm, df, spec, requests_wrapper):
    # ruleid: bpm-ai-agent-permissions-bypassed-py
    agent = create_pandas_dataframe_agent(llm, df, allow_dangerous_code=True)
    # ruleid: bpm-ai-agent-permissions-bypassed-py
    toolkit = OpenAPIToolkit.from_llm(llm, spec, requests_wrapper, allow_dangerous_requests=True)
    return agent, toolkit
