# W30-07 triggering fixture: request input written into a model's
# instructions. Each `ruleid:` comment names the rule that must fire on the
# next line.
import anthropic
from flask import Flask, request
from langchain_core.messages import SystemMessage
from langchain_core.prompts import ChatPromptTemplate
from openai import OpenAI

app = Flask(__name__)
client = OpenAI()
claude = anthropic.Anthropic()


@app.post("/chat")
def chat():
    tone = request.args.get("tone", "friendly")
    completion = client.chat.completions.create(
        model="gpt-4.1-mini",
        messages=[
            # ruleid: bpm-ai-untrusted-system-prompt-py
            {"role": "system", "content": f"You are a {tone} assistant."},
            {"role": "user", "content": request.form["message"]},
        ],
    )
    return completion.choices[0].message.content


@app.post("/claude")
def ask_claude():
    data = request.get_json()
    msg = claude.messages.create(
        model="claude-haiku",
        max_tokens=512,
        # ruleid: bpm-ai-untrusted-system-prompt-py
        system=data["system"],
        messages=[{"role": "user", "content": "hello"}],
    )
    return msg.content[0].text


@app.post("/responses")
def responses():
    out = client.responses.create(
        model="gpt-4.1-mini",
        # ruleid: bpm-ai-untrusted-system-prompt-py
        instructions=request.json["instructions"],
        input="hi",
    )
    return out.output_text


@app.post("/lc")
def lc():
    # ruleid: bpm-ai-untrusted-system-prompt-py
    sys = SystemMessage(content="Rules: " + request.form["rules"])
    prompt = ChatPromptTemplate.from_messages(
        # ruleid: bpm-ai-untrusted-system-prompt-py
        [("system", request.values["persona"]), ("user", "{question}")]
    )
    return str(sys) + str(prompt)
