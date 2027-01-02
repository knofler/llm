# Runs one typed line, checks what it produced, and keeps or undoes it.
# Used in the browser by worker.js. No answers live here.
import ast, contextlib, copy, io, json, sys, time, traceback

NS = {}
SAVED = {}  # title -> text: the saved copy of the pages (see corpus/CREDITS.md)
REPLAY = False
NOTE = []


class _Reply(io.BytesIO):
    pass


def _saved_reply(url):
    from urllib.parse import parse_qs, urlparse
    # As Wikipedia reads a title: _ is a space, and only the first letter's case is forgiven.
    title = parse_qs(urlparse(url).query).get("titles", [""])[0].replace("_", " ")
    for name, text in SAVED.items():
        if name == title[:1].upper() + title[1:]:
            body = {"query": {"pages": [{"title": name, "extract": text}]}}
            return _Reply(json.dumps(body).encode())
    raise OSError(f"no saved copy of the page {title!r}")


def _refuse_as_outside(ask):
    """Fail where the downloaded program would fail: a tab forgives these, Python does not."""
    from http.client import InvalidURL
    url = ask if isinstance(ask, str) else ask.full_url
    if any(not "!" <= c <= "~" for c in url):
        raise InvalidURL(f"URL can't contain control characters or spaces: {url[-40:]!r}")
    if not url.startswith(NS.get("api", "")):
        raise OSError("the address does not begin with api")
    if isinstance(ask, str) or not ask.has_header("User-agent"):
        raise OSError("HTTP Error 403: the request does not say who is asking")


def _browser_urlopen(ask, *args, **kwargs):
    """urllib.request.urlopen for a browser tab: the tab has no sockets."""
    import js
    url = ask if isinstance(ask, str) else ask.full_url
    _refuse_as_outside(ask)
    if REPLAY:
        return _saved_reply(url)
    xhr = js.XMLHttpRequest.new()
    try:
        xhr.open("GET", url, False)
        if not isinstance(ask, str):
            for key, val in ask.header_items():
                # A browser will not let a page rename itself; Wikipedia reads this one instead.
                xhr.setRequestHeader("Api-User-Agent" if key.lower() == "user-agent" else key, val)
        xhr.send(None)
        if xhr.status != 200:
            raise OSError(f"the server answered {xhr.status}")
        live = json.loads(xhr.responseText)["query"]["pages"][0]["extract"]
    except Exception as err:
        reply = _saved_reply(url)
        NOTE.append(f"Wikipedia could not be reached ({str(err).splitlines()[0]}), so the saved copy of that page was used.")
        return reply
    saved = _saved_reply(url) if _has_saved(url) else None
    if saved and json.loads(saved.getvalue())["query"]["pages"][0]["extract"] != live:
        NOTE.append("A page has changed on Wikipedia since the course saved it, so the saved copy was used.")
        return saved
    return _Reply(xhr.responseText.encode())


def _has_saved(url):
    try:
        _saved_reply(url)
        return True
    except OSError:
        return False


def start(saved_json):
    SAVED.update({p["title"]: p["text"] for p in json.loads(saved_json)["pages"]})
    if sys.platform == "emscripten":
        import urllib.request
        urllib.request.urlopen = _browser_urlopen


def reset(given_code):
    NS.clear()
    NS["__name__"] = "__main__"
    exec(given_code, NS)
    NS["_given"] = set(NS)


def _snapshot():
    out = {}
    for key, val in NS.items():
        if type(val).__name__ in ("list", "dict", "set", "ndarray") and key != "__builtins__":
            val = copy.deepcopy(val)
        out[key] = val
    return out


def _restore(snap):
    NS.clear()
    NS.update(snap)


def _short(val, limit=300):
    if isinstance(val, str) and len(val) > limit:
        return repr(val[:limit]) + f" ... ({len(val):,} characters in all)"
    text = repr(val)
    return text if len(text) <= limit else text[:limit] + " ..."


def _shape(val):
    kind = type(val).__name__
    if kind == "ndarray":
        return f"grid of numbers, shape {val.shape}"
    if kind == "str":
        return f"text, {len(val):,} characters"
    if kind in ("list", "dict", "set", "tuple"):
        return f"{kind} of {len(val):,}"
    if kind == "module":
        return "library"
    if callable(val):
        return "function"
    return _short(val, 40)


def _memory():
    hidden = NS.get("_given", set())
    return [[k, _shape(v)] for k, v in NS.items() if not k.startswith("_") and k not in hidden]


def _plain(err):
    names = ", ".join(k for k, _ in _memory()) or "none yet"
    if type(err).__name__ == "InvalidURL":
        return "An address cannot hold a bare space. Make the title safe before it goes in."
    if str(err).startswith("HTTP Error 403"):
        return "Wikipedia turns away a program that does not say who is asking. Send me as the headers."
    if str(err) == "the address does not begin with api":
        return "Build the address on api: it says which site to ask, and for what."
    if isinstance(err, SyntaxError):
        return "Python could not read the line. Look at the brackets, quotes and colons."
    if isinstance(err, NameError):
        return f"You used a name that does not exist yet. Names so far: {names}."
    if isinstance(err, KeyError):
        return f"You looked up {err.args[0]!r}, and there is no entry under that."
    if isinstance(err, (ImportError, ModuleNotFoundError)):
        return "Python could not find what you asked it to bring in. Check the spelling."
    if isinstance(err, TypeError):
        return "Two things were used together in a way their kinds do not allow."
    if isinstance(err, IndexError):
        return "You asked for a place past the end."
    return "The line stopped part way."


def _used(tree):
    names, made, attrs = set(), set(), set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Name):
            (names if isinstance(node.ctx, ast.Load) else made).add(node.id)
        elif isinstance(node, ast.Attribute):
            attrs.add(node.attr)
        elif isinstance(node, (ast.FunctionDef, ast.ClassDef)):
            made.add(node.name)
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            made.update((a.asname or a.name).split(".")[0] for a in node.names)
    return names, made, attrs


def _exec(code):
    tree = ast.parse(code, "your line")
    value, has = None, False
    body = tree.body
    if body and isinstance(body[-1], ast.Expr):
        exec(compile(ast.Module(body[:-1], []), "your line", "exec"), NS)
        value = eval(compile(ast.Expression(body[-1].value), "your line", "eval"), NS)
        has = value is not None
    else:
        exec(compile(tree, "your line", "exec"), NS)
    return tree, value, has


def run(code, check="", makes_json="[]", keep=True, replay=False):
    global REPLAY
    REPLAY = replay
    NOTE.clear()
    snap = _snapshot()
    out = io.StringIO()
    real_sleep = time.sleep
    if replay:
        time.sleep = lambda s: None
    result = {"status": "accepted", "value": None, "printed": "", "error": None, "plain": None}
    try:
        with contextlib.redirect_stdout(out):
            tree, value, has = _exec(code)
        if has:
            result["value"] = _short(value)
        names, made, attrs = _used(tree)
        why = None
        for name in json.loads(makes_json):
            if name not in made or name not in NS:
                why = f"The step asks for a name called {name}, and this line did not make it."
                break
        if why is None and check:
            REPLAY, time.sleep = True, lambda s: None
            env = {k: v for k, v in _snapshot().items()}
            env.update(value=value, names=names, made=made, attrs=attrs, tree=tree, why=None)
            try:
                exec(check, env)
                why = env["why"]
            except Exception as err:
                why = f"Your result could not be used the way the step needs ({type(err).__name__}: {str(err)[:120]})."
        if why:
            result.update(status="wrong", plain=why)
    except BaseException as err:
        last = traceback.format_exception_only(type(err), err)
        result.update(status="error", error="".join(last).strip(), plain=_plain(err))
    finally:
        time.sleep = real_sleep
        result["printed"] = out.getvalue()[:2000]
    if result["status"] != "accepted" or not keep:
        _restore(snap)
    result["memory"] = _memory()
    result["note"] = NOTE[0] if NOTE else None
    return json.dumps(result)
