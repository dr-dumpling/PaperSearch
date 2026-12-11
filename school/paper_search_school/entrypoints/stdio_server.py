"""The backend's side of its conversation with PaperSearch: the part of MCP's stdio protocol PaperSearch uses.

PaperSearch starts the backend as a child process and writes to it one JSON-RPC 2.0 message per line; the
backend answers on its standard output the same way. This module answers ``initialize``, ``ping``,
``tools/list`` and ``tools/call``, sends ``notifications/progress`` for a call that asked for it (its
``_meta.progressToken``), and stops a call on ``notifications/cancelled``. It replaced the ``mcp`` package
(2026-12-07): the messages are the same, so PaperSearch before and after the change talks to either backend,
without the package's two dozen dependencies or the half second it took to load.

Behaviour kept from the package: every request runs as its own task, so a download runs while the batch's
progress is reported beside it; a plain function runs on a worker thread, a coroutine on the loop; a call's
arguments are checked against its signature, unknown ones left out; a tool's failure is a result with
``isError``, its text "Error executing tool <name>: ..."; a cancelled call is never answered.
"""
from __future__ import annotations

import asyncio
import contextvars
import functools
import inspect
import json
import os
import re
import sys
import threading
import types
import typing
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any, Callable, Literal, get_args, get_origin

#: The protocol versions this server answers to; an unknown one gets ``DEFAULT_PROTOCOL_VERSION``.
PROTOCOL_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
DEFAULT_PROTOCOL_VERSION = "2025-06-18"
#: The worker threads for plain functions (the package's thread limiter allowed as many).
WORKER_THREADS = 40

PARSE_ERROR = -32700
INVALID_REQUEST = -32600
METHOD_NOT_FOUND = -32601
INTERNAL_ERROR = -32603

_INTEGER = re.compile(r"^[+-]?\d+$")


class Context:
    """What a tool gets in its parameter annotated ``Context``: progress for the call that asked for it."""

    def __init__(self, server: "StdioServer", progress_token: Any) -> None:
        self._server = server
        self._token = progress_token

    async def report_progress(self, progress: float, total: float | None = None, message: str | None = None) -> None:
        """``notifications/progress`` with the call's token; nothing when the caller sent none."""
        if self._token is None:
            return
        params: dict[str, Any] = {"progressToken": self._token, "progress": progress}
        if total is not None:
            params["total"] = total
        if message is not None:
            params["message"] = message
        self._server.send({"jsonrpc": "2.0", "method": "notifications/progress", "params": params})


class ArgumentError(ValueError):
    """A call's argument does not fit the tool's signature."""


@dataclass
class Tool:
    name: str
    fn: Callable[..., Any]
    description: str
    input_schema: dict[str, Any]
    output_schema: dict[str, Any]
    hints: dict[str, Any]
    required: list[str]
    context_param: str | None
    is_async: bool

    @property
    def inputSchema(self) -> dict[str, Any]:  # noqa: N802 - the name tools/list gives it
        return self.input_schema

    def definition(self) -> dict[str, Any]:
        return {"name": self.name, "description": self.description, "inputSchema": self.input_schema,
                "outputSchema": self.output_schema}

    def arguments(self, given: Any) -> dict[str, Any]:
        """The call's arguments checked against the signature: unknown ones left out, a missing required one
        or a value of the wrong type an ``ArgumentError``."""
        if given is None:
            given = {}
        if not isinstance(given, dict):
            raise ArgumentError("arguments must be an object")
        missing = [name for name in self.required if name not in given]
        if missing:
            raise ArgumentError(f"missing required argument {', '.join(missing)}")
        return {name: _check(value, self.hints[name], name)
                for name, value in given.items() if name in self.hints}


class StdioServer:
    """Tools registered with ``@server.tool()``, served on standard input and output by ``run()``."""

    def __init__(self, name: str, instructions: str = "", version: str = "") -> None:
        self.name = name
        self.instructions = instructions
        self.version = version
        self.tools: dict[str, Tool] = {}
        self._write_lock = threading.Lock()
        self._out: Any = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._executor: ThreadPoolExecutor | None = None
        self._inflight: dict[str, asyncio.Task] = {}

    # Registering -------------------------------------------------------------------------------------------

    def tool(self, name: str | None = None) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
        """Registers the function as a tool (its name, else ``name``) and gives it back unchanged."""

        def register(fn: Callable[..., Any]) -> Callable[..., Any]:
            tool = _describe(fn, name or fn.__name__)
            self.tools[tool.name] = tool
            return fn

        return register

    async def list_tools(self) -> list[Tool]:
        return list(self.tools.values())

    # Serving -----------------------------------------------------------------------------------------------

    def run(self) -> None:
        """Serves until standard input ends. Calls still running then are cancelled, not waited for (a download's
        thread finishes on its own; ``server.main`` closes the batch's browser after it)."""
        protocol_in, self._out = _protocol_streams()
        loop = asyncio.new_event_loop()
        self._loop = loop
        self._executor = ThreadPoolExecutor(max_workers=WORKER_THREADS, thread_name_prefix="school-tool")
        loop.set_default_executor(self._executor)
        try:
            loop.run_until_complete(self._serve(protocol_in))
        finally:
            tasks = [task for task in asyncio.all_tasks(loop) if not task.done()]
            for task in tasks:
                task.cancel()
            if tasks:
                loop.run_until_complete(asyncio.gather(*tasks, return_exceptions=True))
            # Not loop.shutdown_default_executor(): it would wait for a download still on its thread.
            loop.close()
            self._loop = None

    async def _serve(self, protocol_in: Any) -> None:
        loop = asyncio.get_running_loop()
        lines: asyncio.Queue[bytes | None] = asyncio.Queue()

        def read() -> None:
            try:
                for raw in protocol_in:
                    loop.call_soon_threadsafe(lines.put_nowait, raw)
            except (OSError, ValueError):
                pass
            finally:
                try:
                    loop.call_soon_threadsafe(lines.put_nowait, None)
                except RuntimeError:
                    pass  # the loop has closed

        threading.Thread(target=read, name="school-stdin", daemon=True).start()
        while (raw := await lines.get()) is not None:
            if raw.strip():
                self._dispatch(raw)

    def _dispatch(self, raw: bytes) -> None:
        try:
            message = json.loads(raw)
        except ValueError:
            self.send({"jsonrpc": "2.0", "id": None, "error": {"code": PARSE_ERROR, "message": "Parse error"}})
            return
        if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
            if isinstance(message, dict) and "id" in message:
                self._send_error(message["id"], INVALID_REQUEST, "Invalid request")
            return
        method = message.get("method")
        if not isinstance(method, str):
            return  # a response: this server sends no requests
        params = message.get("params") if isinstance(message.get("params"), dict) else {}
        if "id" not in message:
            self._notification(method, params)
            return
        request_id = message["id"]
        task = asyncio.get_running_loop().create_task(self._request(request_id, method, params))
        key = _key(request_id)
        self._inflight[key] = task
        task.add_done_callback(lambda _done, key=key: self._inflight.pop(key, None))

    def _notification(self, method: str, params: dict[str, Any]) -> None:
        if method == "notifications/cancelled":
            task = self._inflight.get(_key(params.get("requestId")))
            if task is not None:
                task.cancel()
        # notifications/initialized and the rest need nothing.

    async def _request(self, request_id: Any, method: str, params: dict[str, Any]) -> None:
        try:
            if method == "initialize":
                result = self._initialize(params)
            elif method == "ping":
                result = {}
            elif method == "tools/list":
                result = {"tools": [tool.definition() for tool in self.tools.values()]}
            elif method == "tools/call":
                result = await self._call(params)
            elif method == "prompts/list":
                result = {"prompts": []}
            elif method == "resources/list":
                result = {"resources": []}
            elif method == "resources/templates/list":
                result = {"resourceTemplates": []}
            else:
                self._send_error(request_id, METHOD_NOT_FOUND, f"Method not found: {method}")
                return
        except asyncio.CancelledError:
            raise  # a cancelled request is never answered
        except Exception as error:  # noqa: BLE001 - every failure becomes the request's error
            self._send_error(request_id, INTERNAL_ERROR, str(error) or type(error).__name__)
            return
        self.send({"jsonrpc": "2.0", "id": request_id, "result": result})

    def _initialize(self, params: dict[str, Any]) -> dict[str, Any]:
        asked = params.get("protocolVersion")
        answer: dict[str, Any] = {
            "protocolVersion": asked if asked in PROTOCOL_VERSIONS else DEFAULT_PROTOCOL_VERSION,
            "capabilities": {"prompts": {"listChanged": False},
                             "resources": {"subscribe": False, "listChanged": False},
                             "tools": {"listChanged": False}},
            "serverInfo": {"name": self.name, "version": self.version},
        }
        if self.instructions:
            answer["instructions"] = self.instructions
        return answer

    async def _call(self, params: dict[str, Any]) -> dict[str, Any]:
        name = params.get("name")
        tool = self.tools.get(name) if isinstance(name, str) else None
        if tool is None:
            return _error_result(f"Unknown tool: {name}")
        try:
            kwargs = tool.arguments(params.get("arguments"))
        except ArgumentError as error:
            return _error_result(f"Error executing tool {tool.name}: {error}")
        if tool.context_param:
            meta = params.get("_meta") if isinstance(params.get("_meta"), dict) else {}
            kwargs[tool.context_param] = Context(self, meta.get("progressToken"))
        try:
            if tool.is_async:
                value = await tool.fn(**kwargs)
            else:
                run = functools.partial(contextvars.copy_context().run, tool.fn, **kwargs)
                value = await asyncio.get_running_loop().run_in_executor(self._executor, run)
        except asyncio.CancelledError:
            raise
        except Exception as error:  # noqa: BLE001 - a tool's failure is its result
            return _error_result(f"Error executing tool {tool.name}: {error}")
        text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
        return {"content": [{"type": "text", "text": text}], "structuredContent": {"result": text}, "isError": False}

    # Writing -----------------------------------------------------------------------------------------------

    def send(self, message: dict[str, Any]) -> None:
        """One message, one line, UTF-8. A caller that went away is not an error here: reading ends next."""
        data = (json.dumps(message, ensure_ascii=False) + "\n").encode("utf-8")
        with self._write_lock:
            out = self._out
            if out is None:
                return
            try:
                out.write(data)
                out.flush()
            except (OSError, ValueError):
                self._out = None

    def _send_error(self, request_id: Any, code: int, message: str) -> None:
        self.send({"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message}})


def _protocol_streams() -> tuple[Any, Any]:
    """Standard input, and standard output kept for the protocol alone: file descriptor 1 then points at standard
    error, so a stray print here, or a child process's output, cannot break a message."""
    protocol_in = sys.stdin.buffer
    try:
        sys.stdout.flush()
        out_fd = os.dup(sys.stdout.fileno())
        os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
        return protocol_in, os.fdopen(out_fd, "wb")
    except (OSError, ValueError, AttributeError):
        return protocol_in, sys.stdout.buffer


def _key(request_id: Any) -> str:
    return json.dumps(request_id)


def _error_result(text: str) -> dict[str, Any]:
    return {"content": [{"type": "text", "text": text}], "isError": True}


# Signatures ----------------------------------------------------------------------------------------------------


def _describe(fn: Callable[..., Any], name: str) -> Tool:
    hints = typing.get_type_hints(fn)
    properties: dict[str, Any] = {}
    required: list[str] = []
    context_param = None
    checked: dict[str, Any] = {}
    for param in inspect.signature(fn).parameters.values():
        annotation = hints.get(param.name, Any)
        if annotation is Context or _without_none(annotation) is Context:
            context_param = param.name
            continue
        schema = {**_schema(annotation), "title": param.name.replace("_", " ").title()}
        if param.default is inspect.Parameter.empty:
            required.append(param.name)
        else:
            schema["default"] = param.default
        properties[param.name] = schema
        checked[param.name] = annotation
    input_schema: dict[str, Any] = {"properties": properties}
    if required:
        input_schema["required"] = required
    input_schema.update({"title": f"{fn.__name__}Arguments", "type": "object"})
    output_schema = {"properties": {"result": {"title": "Result", "type": "string"}}, "required": ["result"],
                     "title": f"{fn.__name__}Output", "type": "object"}
    return Tool(name=name, fn=fn, description=inspect.getdoc(fn) or "", input_schema=input_schema,
                output_schema=output_schema, hints=checked, required=required, context_param=context_param,
                is_async=inspect.iscoroutinefunction(fn))


def _is_union(annotation: Any) -> bool:
    return get_origin(annotation) in (typing.Union, types.UnionType)


def _without_none(annotation: Any) -> Any:
    if _is_union(annotation):
        rest = [arg for arg in get_args(annotation) if arg is not type(None)]
        if len(rest) == 1:
            return rest[0]
    return annotation


_JSON_TYPES = {str: "string", bool: "boolean", int: "integer", float: "number"}


def _schema(annotation: Any) -> dict[str, Any]:
    """The JSON Schema the ``mcp`` package (pydantic) gave the same annotation."""
    if annotation is Any:
        return {}
    if _is_union(annotation):
        branches = [_schema(arg) for arg in get_args(annotation) if arg is not type(None)]
        if type(None) in get_args(annotation):
            branches.append({"type": "null"})
        return {"anyOf": branches} if len(branches) > 1 else branches[0]
    origin = get_origin(annotation)
    if origin is Literal:
        values = list(get_args(annotation))
        kinds = {_JSON_TYPES[type(value)] for value in values}
        schema: dict[str, Any] = {"const": values[0]} if len(values) == 1 else {"enum": values}
        if len(kinds) == 1:
            schema["type"] = kinds.pop()
        return schema
    if annotation in _JSON_TYPES:
        return {"type": _JSON_TYPES[annotation]}
    if annotation is dict or origin is dict:
        return {"additionalProperties": True, "type": "object"}
    if annotation is list or origin is list:
        items = get_args(annotation)
        return {"items": _schema(items[0]) if items else {}, "type": "array"}
    raise TypeError(f"no JSON Schema for {annotation!r}")


def _check(value: Any, annotation: Any, name: str) -> Any:
    """``value`` as the annotation takes it, the way pydantic's lax mode did for what PaperSearch sends: a whole
    number given as a float or a numeral; otherwise the JSON type must fit."""
    if annotation is Any:
        return value
    if _is_union(annotation):
        options = get_args(annotation)
        if value is None and type(None) in options:
            return None
        for option in options:
            if option is type(None):
                continue
            try:
                return _check(value, option, name)
            except ArgumentError:
                continue
        raise ArgumentError(f"{name}: {value!r} fits none of its types")
    origin = get_origin(annotation)
    if origin is Literal:
        for allowed in get_args(annotation):
            if value == allowed and type(value) is type(allowed):
                return value
        raise ArgumentError(f"{name}: {value!r} is not one of {list(get_args(annotation))!r}")
    if annotation is bool:
        if isinstance(value, bool):
            return value
        raise ArgumentError(f"{name}: expected a boolean, got {value!r}")
    if annotation is int:
        if isinstance(value, int) and not isinstance(value, bool):
            return value
        if isinstance(value, float) and value.is_integer():
            return int(value)
        if isinstance(value, str) and _INTEGER.match(value.strip()):
            return int(value.strip())
        raise ArgumentError(f"{name}: expected an integer, got {value!r}")
    if annotation is float:
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return float(value)
        raise ArgumentError(f"{name}: expected a number, got {value!r}")
    if annotation is str:
        if isinstance(value, str):
            return value
        raise ArgumentError(f"{name}: expected a string, got {value!r}")
    if annotation is dict or origin is dict:
        if isinstance(value, dict):
            return value
        raise ArgumentError(f"{name}: expected an object, got {value!r}")
    if annotation is list or origin is list:
        if not isinstance(value, list):
            raise ArgumentError(f"{name}: expected an array, got {value!r}")
        items = get_args(annotation)
        return [_check(item, items[0], f"{name}[{index}]") for index, item in enumerate(value)] if items else value
    raise ArgumentError(f"{name}: unsupported type {annotation!r}")
