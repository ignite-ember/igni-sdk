"""igni server's answers to an app's calls: refused, unavailable, or the body asked for."""

from __future__ import annotations

import httpx
from pydantic import BaseModel, ValidationError

from igni_client.errors import NotAllowed, Unavailable


def checked(response: httpx.Response, *, what: str) -> None:
    if response.status_code in (400, 403, 409, 422):
        raise NotAllowed(f"igni server refused {what}: {response.text}")
    if response.status_code >= 300:
        raise Unavailable(f"igni server answered {what} with {response.status_code}")


def parsed[Body: BaseModel](response: httpx.Response, model: type[Body], *, what: str) -> Body:
    checked(response, what=what)
    try:
        return model.model_validate_json(response.content)
    except ValidationError as exc:
        raise Unavailable(f"igni server answered {what} with something else") from exc
