"""Model-call cost shapes (W30-06), Python."""
import anthropic
import openai

client = anthropic.Anthropic()
oai = openai.OpenAI()


def summarise_all(docs):
    out = []
    for doc in docs:
        r = client.messages.create(
            model="claude-haiku-4-5",
            max_tokens=400,
            messages=[{"role": "user", "content": doc}],
        )
        out.append(r.id)
    return out


def embed_each(texts):
    return [oai.embeddings.create(model="text-embedding-3-small", input=t) for t in texts]


def review(diff):
    return client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=1000,
        system="You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. ",
        messages=[{"role": "user", "content": diff}],
    )


def intent_vector():
    return oai.embeddings.create(model="text-embedding-3-small", input="refund request")


def is_spam(text):
    return oai.chat.completions.create(
        model="gpt-4o",
        max_tokens=3,
        messages=[{"role": "user", "content": "Spam? yes or no. " + text}],
    )
