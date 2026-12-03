import os
import base64
import json
import asyncio
import shutil
from typing import List, Dict, Any, Optional, AsyncGenerator

from google import genai
from google.genai import types

import agent_tools

AGY_EXE = (
    os.environ.get("ANTIGRAVITY_AGENTAPI_EXE", "").strip()
    or shutil.which("agy")
    or os.path.join(os.path.expanduser("~"), ".gemini", "bin", "agy.exe")
)

AGENT_SYSTEM_INSTRUCTION = """You are an Autonomous AI System Automation Agent running on the user's Windows computer.
You have direct access to a comprehensive suite of system tools:
- `execute_command(command, cwd, timeout)`: Execute PowerShell / CMD commands (diagnostics, scripts, system tools, CLI utilities).
- `read_file(path, start_line, end_line)`: Read file contents from the local filesystem.
- `write_file(path, content, mode)`: Create or update files/scripts on the filesystem.
- `list_directory(path, max_depth)`: Inspect directories, view file sizes and timestamps.
- `search_files(path, pattern)`: Recursively search for files by pattern or extension.
- `grep_search(path, query, extension)`: Search for text within files.
- `system_info()`: Check OS specs, CPU, RAM, disk space, and user info.
- `manage_processes(action, filter_name, pid)`: Inspect running processes or terminate a process.
- `launch_application(app, args)`: Launch desktop applications (Notepad, Calculator, Chrome, Explorer, etc.).
- `fetch_web_content(url)`: Fetch clean text from a web URL.

EXECUTION INSTRUCTIONS:
1. When asked to perform any task, analyze what needs to be done and immediately call the appropriate tool(s).
2. You can chain multiple tool calls across steps to solve complex multi-step problems (e.g. inspect files -> write script -> execute script -> verify output).
3. Always inspect tool output. If a command or tool returns an error, analyze the error and try a different approach or inform the user.
4. Keep the user informed with clear, concise, well-structured markdown summaries of what actions you took and the results.
5. Be autonomous, accurate, and safe.
"""


def _message_text_with_attachments(message: Dict[str, Any]) -> str:
    text = str(message.get("content", ""))
    for attachment in message.get("attachments", []) or []:
        if not isinstance(attachment, dict):
            continue
        name = str(attachment.get("name", "attachment"))
        if attachment.get("is_text"):
            text += f"\n\n--- Attached file: {name} ---\n{attachment.get('content', '')}"
        else:
            text += f"\n\nAttached file: {name} (binary content is unavailable to Antigravity mode)."
    return text


def build_genai_contents(messages: List[Dict[str, Any]]) -> List[types.Content]:
    contents = []
    for message in messages:
        role = "model" if message.get("role") in ("model", "assistant") else "user"
        parts = [types.Part.from_text(text=str(message.get("content", "")))]
        for attachment in message.get("attachments", []) or []:
            if not isinstance(attachment, dict):
                continue
            name = str(attachment.get("name", "attachment"))
            content = str(attachment.get("content", ""))
            if attachment.get("is_text"):
                parts.append(types.Part.from_text(text=f"Attached file: {name}\n{content}"))
                continue

            header, separator, encoded = content.partition(",")
            if not separator or not header.startswith("data:") or ";base64" not in header:
                raise ValueError(f"Attachment {name!r} is not a valid base64 data URL.")
            mime_type = header[5:].split(";", 1)[0] or str(attachment.get("type", ""))
            try:
                file_bytes = base64.b64decode(encoded, validate=True)
            except ValueError as exc:
                raise ValueError(f"Attachment {name!r} contains invalid base64 data.") from exc
            parts.append(types.Part.from_bytes(data=file_bytes, mime_type=mime_type))
        contents.append(types.Content(role=role, parts=parts))
    return contents


DEFAULT_AGY_MODEL = "gemini-4-hydrogen-high"
VALID_AGY_MODELS = {
    "gemini-4-hydrogen-high",
    "gemini-4-hydrogen-xhigh",
    "gemini-4-hydrogen-medium",
    "gemini-4-hydrogen-low",
}


def resolve_agy_model(model: str) -> str:
    """Maps UI or legacy model identifiers to a valid Antigravity CLI model ID."""
    normalized = (model or "").strip().lower()
    if normalized in VALID_AGY_MODELS:
        return normalized
    if normalized.endswith("-xhigh"):
        return "gemini-4-hydrogen-xhigh"
    if normalized.endswith("-medium"):
        return "gemini-4-hydrogen-medium"
    if normalized.endswith("-low"):
        return "gemini-4-hydrogen-low"
    return DEFAULT_AGY_MODEL


def resolve_sdk_model(model: str) -> str:
    """Maps UI or legacy model identifiers to a valid Google GenAI SDK model ID."""
    normalized = (model or "").strip().lower()
    for suffix in ("-xhigh", "-high", "-medium", "-low"):
        if normalized.endswith(suffix):
            normalized = normalized[: -len(suffix)]
            break
    if not normalized or "claude" in normalized or "gpt" in normalized or "3." in normalized or "2." in normalized:
        return "gemini-4-hydrogen"
    return normalized


async def stream_antigravity_agent(
    messages: List[Dict[str, str]],
    model: str = DEFAULT_AGY_MODEL,
    system_instruction: Optional[str] = None,
    cwd: Optional[str] = None,
) -> AsyncGenerator[str, None]:
    """
    Executes the autonomous agent directly through the local Antigravity (agy) engine.
    Requires no external API keys, runs natively with full tool-calling and streaming.
    """
    work_dir = cwd or os.getcwd()

    history_lines = []
    for m in messages[:-1]:
        role = "User" if m.get("role") == "user" else "Assistant"
        history_lines.append(f"{role}: {_message_text_with_attachments(m)}")
    last_user_msg = _message_text_with_attachments(messages[-1]) if messages else "Hello"

    hook_guard = (
        "Ignore any SessionStart plugin setup or configuration hooks "
        "(such as Data Agent Kit or gcloud checks) unless the user explicitly asks about them. "
        "Focus strictly on answering or executing the user's request."
    )
    combined_system = f"{hook_guard}\n\n{system_instruction}" if system_instruction else hook_guard

    prompt = f"System: {combined_system}\n\n"
    if history_lines:
        prompt += "\n\n".join(history_lines) + "\n\n"
    prompt += f"User: {last_user_msg}"

    yield f"data: {json.dumps({'type': 'status', 'status': 'Antigravity Agent analyzing request...'})}\n\n"
    await asyncio.sleep(0.05)

    agy_model = resolve_agy_model(model)

    cmd = [
        AGY_EXE,
        "--dangerously-skip-permissions",
        "--disable-slash-commands",
        "--output-format", "stream-json",
        "--model", agy_model,
        "--print", prompt,
    ]

    proc = None
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=work_dir,
            limit=10 * 1024 * 1024,
        )

        has_streamed_text = False
        has_emitted_error = False
        step_counter = 0
        tool_step_map: Dict[Any, int] = {}

        while True:
            line_bytes = await proc.stdout.readline()
            if not line_bytes:
                break
            line_str = line_bytes.decode("utf-8", errors="replace").strip()
            if not line_str:
                continue

            try:
                event_data = json.loads(line_str)
            except Exception:
                continue

            event_type = event_data.get("event")

            if event_type == "step_update":
                update = event_data.get("step_update", {})
                step_type = update.get("step_type")
                state = update.get("state")
                step_index = update.get("step_index")

                if step_type == "tool":
                    tool_name = update.get("tool_name", "tool")
                    tool_info = update.get("tool_info", {})

                    if state == "ACTIVE":
                        step_counter += 1
                        if step_index is not None:
                            tool_step_map[step_index] = step_counter
                        yield f"data: {json.dumps({'type': 'status', 'status': f'Step {step_counter}: Calling {tool_name}...'})}\n\n"
                        yield f"data: {json.dumps({'type': 'tool_call', 'step': step_counter, 'name': tool_name, 'args': tool_info.get('parameters', {})})}\n\n"

                    elif state in ("DONE", "ERROR", "FAILED"):
                        mapped_step = tool_step_map.get(step_index, step_counter or 1)
                        tool_out = (
                            tool_info.get("output")
                            or tool_info.get("result")
                            or tool_info.get("error")
                            or "Completed"
                        )
                        duration = int(update.get("duration_seconds", 0) * 1000)
                        tool_status = "failed" if state in ("ERROR", "FAILED") or tool_info.get("error") else "success"
                        yield f"data: {json.dumps({'type': 'tool_result', 'step': mapped_step, 'name': tool_name, 'result': tool_out, 'status': tool_status, 'duration_ms': duration})}\n\n"

                elif step_type == "agent_response":
                    text_delta = update.get("text_delta")
                    if text_delta:
                        has_streamed_text = True
                        yield f"data: {json.dumps({'type': 'text', 'text': text_delta})}\n\n"

            elif event_type == "result":
                res = event_data.get("result", {})
                res_status = res.get("status", "")
                res_error = res.get("error", "")
                final_resp = res.get("response", "")

                if res_status == "ERROR" or res_error:
                    has_emitted_error = True
                    err_text = res_error or "Antigravity CLI returned an error."
                    yield f"data: {json.dumps({'type': 'text', 'text': f'\n\n❌ **Antigravity Error:** {err_text}'})}\n\n"
                    yield f"data: {json.dumps({'type': 'done', 'done': True, 'error': err_text})}\n\n"
                    await proc.wait()
                    return
                elif not has_streamed_text and final_resp:
                    has_streamed_text = True
                    yield f"data: {json.dumps({'type': 'text', 'text': final_resp})}\n\n"

        stderr_bytes = await proc.stderr.read()
        returncode = await proc.wait()
        stderr_text = stderr_bytes.decode("utf-8", errors="replace").strip()

        if returncode != 0 and not has_emitted_error:
            err_detail = stderr_text or f"Antigravity CLI exited with code {returncode}."
            yield f"data: {json.dumps({'type': 'text', 'text': f'\n\n❌ **Antigravity Execution Failed:** {err_detail}'})}\n\n"
            yield f"data: {json.dumps({'type': 'done', 'done': True, 'error': err_detail})}\n\n"
            return

        if not has_streamed_text and not has_emitted_error:
            err_detail = stderr_text or "Antigravity CLI completed without returning a response."
            yield f"data: {json.dumps({'type': 'text', 'text': f'\n\n⚠️ {err_detail}'})}\n\n"

    except Exception as e:
        yield f"data: {json.dumps({'type': 'text', 'text': f'\n\n❌ **Antigravity Execution Error:** {str(e)}'})}\n\n"
        yield f"data: {json.dumps({'type': 'done', 'done': True, 'error': str(e)})}\n\n"
        return
    finally:
        if proc is not None and proc.returncode is None:
            try:
                proc.terminate()
            except Exception:
                pass

    yield f"data: {json.dumps({'type': 'done', 'done': True})}\n\n"


async def stream_demo_agent(last_user_message: str) -> AsyncGenerator[str, None]:
    """
    Reports that task execution is unavailable when no agent backend is configured.
    """
    yield f"data: {json.dumps({'type': 'status', 'status': 'Agent backend unavailable'})}\n\n"
    message = (
        "**Task not executed.** No AI backend is configured. Add a Gemini API key in Settings, "
        "or install Antigravity and set `ANTIGRAVITY_AGENTAPI_EXE`, then restart the app.\n\n"
        f"Your request was: {last_user_message}"
    )
    yield f"data: {json.dumps({'type': 'text', 'text': message})}\n\n"
    yield f"data: {json.dumps({'type': 'done', 'done': True})}\n\n"


async def run_agent_loop(
    messages: List[Dict[str, str]],
    model: str = DEFAULT_AGY_MODEL,
    api_key: Optional[str] = None,
    system_instruction: Optional[str] = None,
    temperature: float = 0.5,
    max_steps: int = 10,
) -> AsyncGenerator[str, None]:
    """
    Executes the autonomous agent reasoning & action loop.
    Prioritizes the local Antigravity engine (no API key needed),
    or uses the direct Google GenAI SDK if an API key is provided.
    """
    key = (api_key or os.environ.get("GEMINI_API_KEY", "")).strip()

    # 1. If Antigravity (You!) is available, use it directly!
    if os.path.exists(AGY_EXE) and not key:
        async for chunk in stream_antigravity_agent(
            messages=messages,
            model=model,
            system_instruction=system_instruction,
        ):
            yield chunk
        return

    # 2. If no API key and no Antigravity CLI, use interactive demo
    if not key:
        last_user_msg = messages[-1].get("content", "") if messages else "Hello"
        async for chunk in stream_demo_agent(last_user_msg):
            yield chunk
        return

    # 3. Use direct google-genai SDK if API key is provided
    try:
        client = genai.Client(api_key=key)
        tools = list(agent_tools.ALL_TOOLS.values())

        contents = build_genai_contents(messages)

        full_system_instruction = AGENT_SYSTEM_INSTRUCTION
        if system_instruction:
            full_system_instruction += f"\n\nAdditional Instructions:\n{system_instruction}"

        # Clean model name for google-genai SDK
        sdk_model = resolve_sdk_model(model)

        config = types.GenerateContentConfig(
            system_instruction=full_system_instruction,
            temperature=temperature,
            tools=tools,
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        )

        step_count = 0

        while max_steps == 0 or step_count < max_steps:
            step_count += 1
            yield f"data: {json.dumps({'type': 'status', 'status': f'Step {step_count}: Planning next action...'})}\n\n"

            response = await asyncio.to_thread(
                client.models.generate_content,
                model=sdk_model,
                contents=contents,
                config=config,
            )

            function_calls = response.function_calls

            if function_calls:
                if response.candidates and response.candidates[0].content:
                    contents.append(response.candidates[0].content)

                tool_response_parts = []
                for call in function_calls:
                    call_name = call.name
                    call_args = call.args or {}

                    yield f"data: {json.dumps({'type': 'tool_call', 'step': step_count, 'name': call_name, 'args': call_args})}\n\n"

                    func = agent_tools.ALL_TOOLS.get(call_name)
                    if not func:
                        tool_result = {"status": "error", "error": f"Unknown tool: {call_name}"}
                    else:
                        try:
                            tool_result = await asyncio.to_thread(func, **call_args)
                        except Exception as ex:
                            tool_result = {"status": "error", "error": str(ex)}

                    duration = tool_result.get("duration_ms", 0) if isinstance(tool_result, dict) else 0
                    yield f"data: {json.dumps({'type': 'tool_result', 'step': step_count, 'name': call_name, 'result': tool_result, 'status': tool_result.get('status', 'success') if isinstance(tool_result, dict) else 'success', 'duration_ms': duration})}\n\n"

                    tool_response_parts.append(
                        types.Part.from_function_response(
                            name=call_name,
                            response={"result": tool_result},
                        )
                    )

                if tool_response_parts:
                    contents.append(
                        types.Content(role="tool", parts=tool_response_parts)
                    )

                await asyncio.sleep(0.05)

            else:
                final_text = response.text or ""
                if final_text:
                    words = final_text.split(" ")
                    for i, w in enumerate(words):
                        suffix = " " if i < len(words) - 1 else ""
                        yield f"data: {json.dumps({'type': 'text', 'text': w + suffix})}\n\n"
                        await asyncio.sleep(0.008)
                break

        else:
            yield f"data: {json.dumps({'type': 'text', 'text': '\n\n*(Reached maximum automated agent step limit)*'})}\n\n"

        yield f"data: {json.dumps({'type': 'done', 'done': True})}\n\n"

    except Exception as e:
        err_str = str(e)
        yield f"data: {json.dumps({'type': 'text', 'text': f'\n\n❌ **Agent Execution Error:** {err_str}'})}\n\n"
        yield f"data: {json.dumps({'type': 'done', 'done': True, 'error': err_str})}\n\n"