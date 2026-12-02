# W30-07 clean fixture: agents that keep their permission prompts.
from claude_agent_sdk import ClaudeAgentOptions
from langchain_experimental.agents import create_pandas_dataframe_agent

options = ClaudeAgentOptions(permission_mode="default", allowed_tools=["Read"])


def build(llm, df):
    return create_pandas_dataframe_agent(llm, df, allow_dangerous_code=False)
