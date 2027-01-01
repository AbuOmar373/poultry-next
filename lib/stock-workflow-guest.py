"""Guest bootstrap for the bundled WASI interpreter. Never execute on the host."""
import json
import sys
from types import ModuleType, SimpleNamespace

if sys.platform != "wasi":
    raise SystemExit("This bootstrap requires the isolated workflow runtime.")


class Blocked(Exception):
    pass


def stop(message):
    raise Blocked(str(message))


def cint(s, default=0):
    for convert in (int, float):
        try:
            return int(convert(s))
        except (TypeError, ValueError, OverflowError):
            continue
    return default


def flt(s, precision=None):
    try:
        value = float(s.replace(",", "") if isinstance(s, str) else s)
    except (TypeError, ValueError, OverflowError):
        return 0.0
    if precision is None:
        return value
    return round(value) if precision == 0 else round(value, precision)


def utilities(today):
    import datetime

    def getdate(string_date=None):
        value = string_date or today
        if isinstance(value, datetime.datetime):
            return value.date()
        if isinstance(value, datetime.date):
            return value
        return datetime.date.fromisoformat(value)

    def add_days(date, days):
        offset = datetime.timedelta(days=days)
        if isinstance(date, str):
            return (getdate(date) + offset).isoformat()
        return date + offset

    module = ModuleType("frappe.utils")
    module.cint, module.flt = cint, flt
    module.cstr = lambda s: "" if s is None else str(s)
    module.today = module.nowdate = lambda: today
    module.getdate, module.add_days = getdate, add_days
    module.date_diff = module.days_diff = lambda end, start: (getdate(end) - getdate(start)).days
    return module


def object_view(value):
    if isinstance(value, dict):
        return Fields(**{key: object_view(v) for key, v in value.items()})
    if isinstance(value, list):
        return [object_view(v) for v in value]
    return value


class Fields(SimpleNamespace):
    def get(self, key, default=None):
        return vars(self).get(key, default)

    def __getitem__(self, key):
        return vars(self)[key]

    def __setattr__(self, name, value):
        raise AttributeError("read-only field")


class Document(Fields):
    def set(self, key, value):
        setattr(self, key, value)

    def __setattr__(self, name, value):
        if name not in ("priority", "review_note"):
            raise AttributeError("read-only field")
        self._updates[name] = value
        object.__setattr__(self, name, value)

    def __setitem__(self, key, value):
        self.set(key, value)

    def add_comment(self, comment_type, text=None):
        if text is not None and comment_type != "Comment":
            raise ValueError("unsupported comment type")
        self._notify(comment_type if text is None else text)


def evaluate(payload):
    mode = payload["mode"]
    if mode == "validate-all":
        for check in payload["checks"]:
            evaluate(check)
        return {}
    expression = mode in ("condition", "check-condition")
    source = payload["source"]
    code = compile(source, "<workflow>", "eval" if expression else "exec")
    if mode in ("validate", "check-condition"):
        return {}

    updates, messages = {}, []

    def notify(message):
        if len(messages) >= 8:
            raise ValueError("too many messages")
        messages.append(str(message))

    doc = Document(**vars(object_view(payload["doc"])), _updates=updates, _notify=notify)
    translate = lambda value: value
    frappe = ModuleType("frappe")
    frappe.session = Fields(user=payload["actor"])
    frappe.throw, frappe.msgprint, frappe._ = stop, notify, translate
    frappe.utils = utilities(payload["today"])
    sys.modules["frappe"], sys.modules["frappe.utils"] = frappe, frappe.utils
    namespace = {"doc": doc, "frappe": frappe, "_": translate, "__name__": "__workflow__"}
    if expression:
        return {"result": bool(eval(code, namespace))}
    exec(code, namespace)
    return {"updates": updates, "messages": messages}


def main():
    # Normal print and interpreter diagnostics remain inside the output budget.
    # The parent accepts only a small, schema-checked result on stdout.
    sys.stdout = sys.stderr
    try:
        result = evaluate(json.load(sys.stdin))
    except Blocked as err:
        result = {"error": "blocked", "message": str(err)}
    except SyntaxError as err:
        result = {"error": "syntax", "line": err.lineno or 1}
    except MemoryError:
        result = {"error": "limit"}
    except BaseException as err:
        line, tb = 1, err.__traceback__
        while tb is not None:
            if tb.tb_frame.f_code.co_filename == "<workflow>":
                line = tb.tb_lineno
            tb = tb.tb_next
        result = {"error": "runtime", "line": line, "type": type(err).__name__}
    json.dump(result, sys.__stdout__, ensure_ascii=False, allow_nan=False)
    sys.__stdout__.flush()


main()
