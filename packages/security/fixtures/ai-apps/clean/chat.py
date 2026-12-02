# W30-07 clean fixture: near-misses for bpm-ai-untrusted-system-prompt-py.
# None of these may fire.
import anthropic
from flask import Flask, request
from openai import OpenAI

app = Flask(__name__)
client = OpenAI()
claude = anthropic.Anthropic()

SYSTEM_PROMPT = "You are a support bot. Answer from the help centre only."
TONES = {"friendly": "Be friendly.", "formal": "Be formal."}


@app.post("/chat")
def chat():
    # The user's text goes in the user turn; the system turn is a constant.
    completion = client.chat.completions.create(
        model="gpt-4.1-mini",
        messages=[
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": request.form["message"]},
        ],
    )
    return completion.choices[0].message.content


@app.post("/claude")
def ask_claude():
    # Per-request variation picked from a constant table.
    tone = TONES.get(request.args.get("tone", "friendly"), TONES["friendly"])
    msg = claude.messages.create(
        model="claude-haiku",
        max_tokens=512,
        system=SYSTEM_PROMPT + " " + tone,
        messages=[{"role": "user", "content": request.get_json()["question"]}],
    )
    return msg.content[0].text


@app.post("/orders")
def orders():
    # `instructions` on an order is delivery instructions, not a model's.
    return {"item": request.form["item"], "instructions": request.form["instructions"]}
