import os
import json
import asyncio
from typing import List, Optional
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from google import genai
from google.genai import types

import agent_tools
import agent

load_dotenv()

app = FastAPI(title="Gemini AI Studio & Automated Agent", version="2.5.0")

# Available Models powered by Antigravity
AVAILABLE_MODELS = [
    {
        "id": "gemini-4-hydrogen-high",
        "name": "Gemini 4 Hydrogen (High)",
        "badge": "Antigravity Default",
        "description": "Fast, balanced reasoning with full autonomous system tool execution.",
    },
    {
        "id": "gemini-4-hydrogen-xhigh",
        "name": "Gemini 4 Hydrogen (XHigh)",
        "badge": "Deep Thinking",
        "description": "Maximum reasoning effort for complex multi-step engineering tasks.",
    },
    {
        "id": "gemini-4-hydrogen-medium",
        "name": "Gemini 4 Hydrogen (Medium)",
        "badge": "Balanced",
        "description": "Balanced speed and reasoning depth for everyday tasks.",
    },
    {
        "id": "gemini-4-hydrogen-low",
        "name": "Gemini 4 Hydrogen (Low)",
        "badge": "Fast",
        "description": "Lowest-latency responses for quick commands and lookups.",
    },
]


class ChatAttachment(BaseModel):
    name: str
    type: str
    content: str
    is_text: bool = False


class ChatMessage(BaseModel):
    role: str = Field(..., description="user or assistant / model")
    content: str = Field(..., description="The message text content")
    attachments: Optional[List[ChatAttachment]] = None


class ChatRequest(BaseModel):
    messages: List[ChatMessage]
    model: str = agent.DEFAULT_AGY_MODEL
    mode: str = "agent"  # 'agent' or 'chat'
    system_instruction: Optional[str] = None
    temperature: float = 0.5
    max_steps: int = Field(default=10, ge=0)
    api_key: Optional[str] = None


@app.get("/api/models")
async def get_models():
    return {"models": AVAILABLE_MODELS}


@app.get("/api/status")
async def get_status():
    server_key = os.environ.get("GEMINI_API_KEY", "").strip()
    has_agy = os.path.exists(agent.AGY_EXE)
    return {
        "status": "online",
        "engine": "antigravity" if has_agy else ("gemini_api" if server_key else "unavailable"),
        "has_server_api_key": bool(server_key),
        "has_antigravity": has_agy,
        "connected": bool(has_agy or server_key),
        "default_model": agent.DEFAULT_AGY_MODEL,
        "agent_ready": True,
        "tools_count": len(agent_tools.ALL_TOOLS),
    }


@app.get("/api/agent/tools")
async def get_agent_tools():
    """Returns the list and descriptions of all registered system automation tools."""
    return {"tools": agent_tools.TOOL_METADATA}


@app.get("/api/system/status")
async def get_system_status():
    """Returns real-time host system metrics (OS, CPU, memory, disks)."""
    return agent_tools.system_info()


@app.post("/api/chat/stream")
async def chat_stream(req: ChatRequest):
    api_key = (req.api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    messages_dicts = [m.model_dump(exclude_none=True) for m in req.messages]

    # Route to Agent Mode (default)
    if req.mode == "agent":
        return StreamingResponse(
            agent.run_agent_loop(
                messages=messages_dicts,
                model=req.model,
                api_key=api_key,
                system_instruction=req.system_instruction,
                temperature=req.temperature,
                max_steps=req.max_steps,
            ),
            media_type="text/event-stream",
        )

    # Pure Chat Mode: If Antigravity is available, use it without needing API key!
    if os.path.exists(agent.AGY_EXE) and not api_key:
        return StreamingResponse(
            agent.stream_antigravity_agent(
                messages=messages_dicts,
                model=req.model,
                system_instruction=req.system_instruction,
            ),
            media_type="text/event-stream",
        )

    # If external API key provided
    if api_key:
        async def chat_event_generator():
            try:
                client = genai.Client(api_key=api_key)
                contents = agent.build_genai_contents(messages_dicts)
                sdk_model = agent.resolve_sdk_model(req.model)

                config = types.GenerateContentConfig(
                    system_instruction=req.system_instruction,
                    temperature=req.temperature,
                )
                response_stream = client.models.generate_content_stream(
                    model=sdk_model,
                    contents=contents,
                    config=config,
                )
                for chunk in response_stream:
                    if chunk.text:
                        yield f"data: {json.dumps({'type': 'text', 'text': chunk.text})}\n\n"
                        await asyncio.sleep(0.005)
                yield f"data: {json.dumps({'type': 'done', 'done': True})}\n\n"
            except Exception as e:
                err_msg = f"\n\n**Error from Gemini API:** {str(e)}"
                yield f"data: {json.dumps({'type': 'text', 'text': err_msg})}\n\n"
                yield f"data: {json.dumps({'type': 'done', 'done': True, 'error': str(e)})}\n\n"

        return StreamingResponse(
            chat_event_generator(),
            media_type="text/event-stream",
        )

    # Otherwise safe fallback demo
    return StreamingResponse(
        agent.stream_demo_agent(req.messages[-1].content if req.messages else "Hello"),
        media_type="text/event-stream",
    )


# Mount static directory for frontend
static_dir = Path(__file__).parent / "static"
static_dir.mkdir(exist_ok=True)
app.mount("/", StaticFiles(directory=str(static_dir), html=True), name="static")