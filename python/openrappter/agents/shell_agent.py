"""
ShellAgent - Shell command and file operations agent.

The core "hands" of the assistant for interacting with the system.
Provides bash command execution, file reading/writing, and directory listing.

Actions:
  bash  - Execute a shell command
  read  - Read a file's contents
  write - Write content to a file
  list  - List directory contents
  edit  - Replace one exact text in a file by another
  search - Look for words in the files of a folder, or in their names

If no explicit action is provided, the agent infers intent from the query:
  "run ls -la" → bash
  "read /etc/hosts" → read
  "list ~/projects" → list
"""

import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

from openrappter.agents.basic_agent import BasicAgent

try:
    from openrappter.security.exec_safety import ExecSafety
    from openrappter.security.git_places import git_env, git_place
    from openrappter.security.git_safety import shell_words
except ModuleNotFoundError:
    # The brainstem loads single-file agents in isolation. Keep non-shell
    # actions discoverable there, but fail closed if the safety module is absent.
    ExecSafety = None

try:
    from openrappter.security.protected_files import is_protected_file
except ModuleNotFoundError:
    def is_protected_file(path) -> bool:
        """Loaded alone, without the rules: nothing in the OpenRappter home may be written, the workspace included."""
        def real(p):
            text = os.path.normcase(os.path.realpath(os.path.expanduser(str(p)))).lower()
            return re.sub(r'^\\\\\?\\(?:(unc\\)|(?=[a-z]:))', lambda m: '\\\\' if m[1] else '', text)  # Windows can give the long spelling back.

        def which(p):
            try:
                it = os.stat(p)
                number = it.st_ino & 0xFFFFFFFFFFFFFFFF
                return (it.st_dev & 0xFFFFFFFF, number) if number not in (0, 0xFFFFFFFFFFFFFFFF) else None
            except (OSError, ValueError):
                return None
        homes = [real(os.getenv("OPENRAPPTER_HOME") or "~/.openrappter")]
        if os.getenv("OPENRAPPTER_NEEDS_DIR"):
            homes.append(real(os.environ["OPENRAPPTER_NEEDS_DIR"]))
        at = real(path)
        if re.match(r'[a-z]:|\\\\', at) and ('?' in at or ':' in at[2:] or re.match(r'\\\\(\.|localhost|127\.[^\\]*)\\|[a-z]:\\\$extend(\\|$)', at)):
            return True  # It does not say plainly where it lies.
        known, up = {which(home) for home in homes} - {None}, at
        while os.path.dirname(up) != up:
            up = os.path.dirname(up)
            if which(up) in known:
                return True
        return any(at == home or at.startswith(home + os.sep) for home in homes)


# Folders with nothing in them that a person wrote.
_SKIPPED = {'.git', 'node_modules', 'dist', 'build', '.venv', '__pycache__', '.next', 'target', '.cache'}


def _page(content: str, first: int, lines: int, room: int = 40_000) -> dict:
    """Lines from `first` (counted from 1) and on, as many as fit. The next page is named."""
    every, first, picked, used = content.split("\n"), max(1, first), [], 0
    for line in every[first - 1:first - 1 + max(1, lines)]:
        if picked and used + len(line) > room:
            break
        picked.append(line[:room] + "…" if len(line) > room else line)
        used += len(line) + 1
    after = first + len(picked)
    return {"content": "\n".join(picked), "from_line": first, "lines": len(every), **({"next_offset": after} if after <= len(every) else {})}


class ShellAgent(BasicAgent):
    def __init__(self, exec_safety=None):
        self.name = 'Shell'
        self.metadata = {
            "name": self.name,
            "description": "Executes shell commands and file operations. Use this to run commands, read, search, edit or write files, or list directories. To change a file that is there, use edit rather than write.",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "description": "The action to perform.",
                        "enum": ["bash", "read", "write", "list", "edit", "search"]
                    },
                    "command": {
                        "type": "string",
                        "description": "Shell command to execute (for 'bash' action)."
                    },
                    "path": {
                        "type": "string",
                        "description": "File or directory path (for read/write/list/edit/search actions)."
                    },
                    "content": {
                        "type": "string",
                        "description": "Content to write (for 'write' action)."
                    },
                    "offset": {"type": "number", "description": "First line to read, counted from 1 (for 'read' action). A long file names the next one."},
                    "limit": {"type": "number", "description": "How many lines to read (for 'read' action)."},
                    "old_text": {"type": "string", "description": "The exact text to replace, with its spaces (for 'edit' action). It must stand there once."},
                    "new_text": {"type": "string", "description": "What comes in its place (for 'edit' action)."},
                    "replace_all": {"type": "boolean", "description": "Replace every place where old_text stands (for 'edit' action)."},
                    "pattern": {"type": "string", "description": "Words to look for in the files under path (for 'search' action)."},
                    "names": {"type": "boolean", "description": "Look in the names of files instead of what is in them (for 'search' action)."},
                    "query": {
                        "type": "string",
                        "description": "Natural language query that may contain the command or path."
                    },
                    "approval_id": {
                        "type": "string",
                        "description": "Single-use approval token id obtained after a blocked command was reviewed and approved. Must match the exact command it was issued for."
                    }
                },
                "required": []
            }
        }
        super().__init__(name=self.name, metadata=self.metadata)
        # Enforces injection detection, safe-binary allowlisting, and approval tokens.
        self._exec_safety = (
            exec_safety
            if exec_safety is not None
            else (ExecSafety() if ExecSafety is not None else None)
        )

    def get_exec_safety(self):
        """Access to the underlying safety engine, e.g. to review/resolve approval tokens."""
        return self._exec_safety

    def perform(self, **kwargs):
        """Execute the requested action."""
        action = kwargs.get('action', '')
        command = kwargs.get('command', '')
        path = kwargs.get('path', '')
        content = kwargs.get('content', '')
        query = kwargs.get('query', '')
        approval_id = kwargs.get('approval_id')
        
        # Try to infer action from query if not specified
        if not action and query:
            action, command, path, content = self._parse_query(query)
        
        if action == 'bash' or (command and not action):
            return self._execute_bash(command or query, approval_id)
        elif action == 'read':
            return self._read_file(path or query, kwargs.get('offset'), kwargs.get('limit'))
        elif action == 'edit':
            return self._edit_file(path, str(kwargs.get('old_text') or ''), str(kwargs.get('new_text') or ''), kwargs.get('replace_all') is True)
        elif action == 'search':
            return self._search_files(path or '.', str(kwargs.get('pattern') or query or ''), kwargs.get('names') is True)
        elif action == 'write':
            return self._write_file(path, content)
        elif action == 'list':
            return self._list_directory(path or '.')
        else:
            # Default: try as bash command
            if query:
                return self._execute_bash(query, approval_id)
            return json.dumps({
                "status": "error",
                "message": "No action specified. Use: bash, read, write, edit, search, or list"
            })
    
    def _parse_query(self, query: str) -> tuple:
        """Parse natural language query to determine action."""
        q_lower = query.lower()
        
        # Detect bash commands
        if q_lower.startswith(('run ', 'execute ', '$ ')):
            for prefix in ['run ', 'execute ', '$ ']:
                if q_lower.startswith(prefix):
                    return 'bash', query[len(prefix):], '', ''
        
        # Detect file read
        if q_lower.startswith(('read ', 'show ', 'cat ')):
            for prefix in ['read ', 'show ', 'cat ']:
                if q_lower.startswith(prefix):
                    return 'read', '', query[len(prefix):].strip(), ''
        
        # Detect directory listing
        if q_lower in ['ls', 'dir'] or q_lower.startswith('list '):
            path = '.'
            if q_lower.startswith('list '):
                path = query[5:].strip() or '.'
            return 'list', '', path, ''
        
        # Default to bash
        return 'bash', query, '', ''
    
    @staticmethod
    def _own_programs_only(safety, place):
        """Windows looks in the folder before it looks where its programs are. Not for a command nobody was asked about."""
        if sys.platform != 'win32' or not safety.safe or safety.requires_approval or place:
            return None
        return {**os.environ, 'NoDefaultCurrentDirectoryInExePath': '1'}

    def _execute_bash(self, command: str, approval_id: str = None) -> str:
        """Execute a shell command, enforcing safety checks and approval tokens first."""
        if not command:
            return json.dumps({
                "status": "error",
                "message": "No command provided"
            })

        if self._exec_safety is None:
            return json.dumps({
                "status": "error",
                "message": "Shell execution is unavailable because the safety module could not be loaded",
                "blocked": True,
            })

        normalized = self._exec_safety.normalize_command(command)
        command = normalized  # These words are checked, and these run.
        safety = self._exec_safety.check_command(normalized)

        git = safety.binary == 'git'
        place = git_place(command) if git and safety.safe and not safety.requires_approval else None

        if not safety.safe or safety.requires_approval or place:
            reason = place or safety.reason or f"Dual-use binary '{safety.binary}' requires explicit approval"
            if approval_id:
                consumed = self._exec_safety.consume_approval_token(approval_id, normalized)
                if not consumed.ok:
                    return json.dumps({
                        "status": "error",
                        "message": f"Command blocked: {reason}. Approval rejected: {consumed.reason}",
                        "blocked": True,
                        "approval_id": approval_id
                    })
                # Approval verified and consumed (single-use) — fall through to execution.
            else:
                token = self._exec_safety.issue_approval_token(normalized)
                return json.dumps({
                    "status": "error",
                    "message": f"Command blocked by safety policy: {reason}. "
                               "Request approval and retry with the same command plus approval_id.",
                    "blocked": True,
                    "approval_required": True,
                    "approval_id": token.id
                })

        try:
            # An approved command runs as it was approved. A git command nobody was asked about runs from the words that
            # were checked, without a shell that could make others of them.
            unasked = git and safety.safe and not safety.requires_approval and not place
            result = subprocess.run(
                shell_words(command) if unasked else command,
                shell=not unasked,
                stdin=subprocess.DEVNULL if git else None,  # Some git commands read a list from there and would wait.
                capture_output=True,
                text=True,
                timeout=30,
                cwd=Path.cwd(),
                env=git_env(command) if unasked else self._own_programs_only(safety, place)
            )
            
            output = result.stdout or result.stderr
            return json.dumps({
                "status": "success",
                "command": command,
                "output": output[:2000] if output else "(no output)",
                "return_code": result.returncode
            })
            
        except subprocess.TimeoutExpired:
            return json.dumps({
                "status": "error",
                "message": "Command timed out after 30 seconds"
            })
        except Exception as e:
            return json.dumps({
                "status": "error",
                "message": str(e)
            })
    
    def _read_file(self, path: str, offset=None, limit=None) -> str:
        """Read a file's contents."""
        if not path:
            return json.dumps({
                "status": "error",
                "message": "No file path provided"
            })
        
        try:
            p = Path(path).expanduser()
            
            if not p.exists():
                return json.dumps({
                    "status": "error",
                    "message": f"File not found: {path}"
                })
            
            if p.is_dir():
                return self._list_directory(path)
            
            content = p.read_text()
            if (offset or 0) > 0 or (limit or 0) > 0:
                return json.dumps({"status": "success", "path": str(p), **_page(content, int(offset or 1), int(limit or 2000)), "size": len(content)})
            truncated = len(content) > 5000
            
            return json.dumps({
                "status": "success",
                "path": str(p),
                "content": content[:5000] if truncated else content,
                "truncated": truncated,
                **({"message": f"Only the beginning. Go on with offset {len(content[:5000].split(chr(10)))}."} if truncated else {}),
                "size": len(content)
            })
            
        except Exception as e:
            return json.dumps({
                "status": "error",
                "message": str(e)
            })
    
    @staticmethod
    def _closed(p) -> str:
        """What must not be written, whichever way."""
        return json.dumps({
            "status": "error",
            "blocked": True,
            "message": f"Not written: {p} belongs to OpenRappter itself or to your Brainstem (approvals, "
                       "settings, sign-ins, code) or is in a repository's own .git folder. Only the owner "
                       "changes that; use the workspace folder, or git commands."
        })

    def _edit_file(self, path: str, old: str, new: str, every: bool) -> str:
        """Replace one exact text by another. Nothing is guessed."""
        def wrong(message):
            return json.dumps({"status": "error", "message": message})
        if not path:
            return wrong("No file path provided")
        try:
            p = Path(path).expanduser()
            if is_protected_file(p):
                return self._closed(p)
            if not p.is_file():
                return wrong(f"File not found: {path}")
            content = p.read_bytes().decode("utf-8")
            if not old:
                return wrong("Say which text to replace (old_text).")
            if old == new:
                return wrong("old_text and new_text are the same.")
            # A file from Windows ends its lines otherwise than a model writes them.
            if old not in content and "\r\n" in content and "\r" not in old:
                old, new = old.replace("\n", "\r\n"), new.replace("\r\n", "\n").replace("\n", "\r\n")
            count = content.count(old)
            if not count:
                return wrong("old_text does not stand in the file. Read it again and copy the lines exactly, with their spaces.")
            if count > 1 and not every:
                return wrong(f"old_text stands there {count} times. Give more of the lines around it, or set replace_all.")
            p.write_bytes(content.replace(old, new).encode("utf-8"))
            where = "one place" if count == 1 else f"{count} places"
            return json.dumps({"status": "success", "path": str(p), "message": f"Changed {where} in {p}"})
        except Exception as e:
            return wrong(str(e))

    def _search_files(self, path: str, words: str, names: bool) -> str:
        """Look for words in the files of a folder, or in their names."""
        if not words:
            return json.dumps({"status": "error", "message": "Say what to look for (pattern)."})
        root, want, found, whole, looked, until = Path(path).expanduser(), words.lower(), [], True, 0, time.monotonic() + 15
        if not root.exists():
            return json.dumps({"status": "error", "message": f"Not found: {path}"})

        def files():
            if root.is_file():
                yield root, str(root)
                return
            for folder, inside, there in os.walk(root):  # Links to folders are not followed.
                inside[:] = sorted(name for name in inside if name not in _SKIPPED)
                for name in sorted(there):
                    file = Path(folder) / name
                    if not file.is_symlink():
                        yield file, file.relative_to(root).as_posix()

        for file, name in files():
            if len(found) >= 100 or time.monotonic() > until:
                whole = False
                break
            if names:
                if want in name.lower():
                    found.append(name)
                continue
            try:
                if not file.is_file() or file.stat().st_size > 2_000_000:
                    continue
                text = file.read_bytes().decode("utf-8", "replace")
            except OSError:
                continue
            if "\0" in text:
                continue  # No text.
            looked += 1
            for at, line in enumerate(text.split("\n"), 1):
                if want in line.lower():
                    if len(found) >= 100:
                        whole = False
                        break
                    found.append(f"{name}:{at}: {line.strip()[:200]}")
        return json.dumps({"status": "success", "path": str(root), "output": "\n".join(found) or "Nothing found.", "count": len(found),
                           **({} if names else {"files_read": looked}),
                           **({} if whole else {"message": "There can be more: look in a smaller folder or for more exact words."})})

    def _write_file(self, path: str, content: str) -> str:
        """Write content to a file."""
        if not path:
            return json.dumps({
                "status": "error",
                "message": "No file path provided"
            })
        
        if not content:
            return json.dumps({
                "status": "error",
                "message": "No content provided to write"
            })
        
        try:
            p = Path(path).expanduser()
            if is_protected_file(p):
                return self._closed(p)
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(content)
            
            return json.dumps({
                "status": "success",
                "path": str(p),
                "bytes_written": len(content),
                "message": f"Wrote {len(content)} bytes to {p}"
            })
            
        except Exception as e:
            return json.dumps({
                "status": "error",
                "message": str(e)
            })
    
    def _list_directory(self, path: str = '.') -> str:
        """List directory contents."""
        try:
            p = Path(path).expanduser()
            
            if not p.exists():
                return json.dumps({
                    "status": "error",
                    "message": f"Directory not found: {path}"
                })
            
            if not p.is_dir():
                return self._read_file(path)
            
            items = []
            entries = sorted(p.iterdir())
            for item in entries[:50]:
                items.append({
                    "name": item.name,
                    "type": "directory" if item.is_dir() else "file",
                    "size": item.stat().st_size if item.is_file() else None
                })
            
            return json.dumps({
                "status": "success",
                "path": str(p),
                "items": items,
                "count": len(items),
                # Only the first ones are listed.
                **({"total": len(entries)} if len(entries) > len(items) else {})
            })
            
        except Exception as e:
            return json.dumps({
                "status": "error",
                "message": str(e)
            })
