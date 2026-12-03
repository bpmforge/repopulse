"""The same jobs without the waste (W30-06 near misses), Python."""
import anthropic
import openai

client = anthropic.Anthropic()
oai = openai.OpenAI()

REVIEW_PROMPT = "You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. "


def embed_all(texts):
    return oai.embeddings.create(model="text-embedding-3-small", input=texts)


def agent(task):
    messages = [{"role": "user", "content": task}]
    while True:
        r = client.messages.create(model="claude-sonnet-4-5", max_tokens=2000, messages=messages)
        if r.stop_reason != "tool_use":
            return r


def review(diff):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=1000,
        system=[{"type": "text", "text": REVIEW_PROMPT, "cache_control": {"type": "ephemeral"}}],
        messages=[{"role": "user", "content": diff}],
    )


def classify(text):
    return oai.chat.completions.create(
        model="gpt-4o-mini",
        max_tokens=3,
        messages=[{"role": "user", "content": "yes or no: " + text}],
    )


def vector_for(text):
    return oai.embeddings.create(model="text-embedding-3-small", input=text)
