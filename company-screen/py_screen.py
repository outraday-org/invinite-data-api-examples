"""Python SDK (`invinite-data-api`) Company Screen & Matrix example.

Runs against the local offline stub by default (no API key, no production fallback).
Pass --live with INVINITE_DATA_API_KEY only when explicitly authorized; live runs are
capped at MAX_PAGES = 2.
"""
from __future__ import annotations

import copy
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import invinite_data_api as sdk
from invinite_data_api.errors import as_api_error
from invinite_data_api.pagination import iterate_pages

HERE = Path(__file__).resolve().parent
MAX_PAGES = 2


def load_fixture(name: str) -> dict[str, Any]:
    return json.loads((HERE / "fixtures" / name).read_text(encoding="utf-8"))


def refusal_of(problem: dict[str, Any]) -> dict[str, Any]:
    """What a refusal says to do: the code, the kind of next step, and where in the request the problem is."""
    return {
        "code": problem["code"],
        "action": problem["action"],
        "retryable": problem["retryable"],
        "paths": [issue.get("path") for issue in problem["errors"]],
    }


def post_raw_screen(base_url: str, body: dict[str, Any], api_key: str) -> tuple[int, str | None, dict[str, Any]]:
    req = urllib.request.Request(
        f"{base_url}/v1/screen?limit=2",
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, resp.headers.get("X-Credits-Charged"), json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        with err:
            return err.code, err.headers.get("X-Credits-Charged"), json.loads(err.read().decode("utf-8"))


def run_py_screen_example(
    base_url: str,
    *,
    api_key: str = "invd_local_stub",
    max_pages: int = MAX_PAGES,
    matrix_companies: str = "SYN1,SYN2,SYN3,SYN4",
) -> dict[str, Any]:
    grouped_body = load_fixture("grouped-where.json")
    flat_body = load_fixture("flat-and.json")
    mixed_and_body = load_fixture("mixed-and.json")
    mixed_or_body = load_fixture("mixed-or.json")
    invalid_mixed_body = load_fixture("invalid-mixed.json")
    invalid_depth_body = load_fixture("invalid-depth.json")
    invalid_duplicate_body = load_fixture("invalid-duplicate-effective.json")
    invalid_pin_body = load_fixture("invalid-unrecognized-pin.json")

    config = sdk.Configuration(host=base_url, access_token=api_key)
    with sdk.ApiClient(config) as client:
        screen = sdk.ScreenApi(client)
        metrics = sdk.MetricsApi(client)

        # 1. Canonical grouped `where` across 2 pages (same body, limit + cursor in query).
        grouped_req = sdk.ScreenCompaniesRequest.from_dict(grouped_body)
        grouped_pages = list(
            iterate_pages(
                screen.screen_companies,
                screen_companies_request=grouped_req,
                limit=2,
                max_pages=max_pages,
            )
        )

        # 2. Separately labeled flat-AND comparison.
        flat_req = sdk.ScreenCompaniesRequest.from_dict(flat_body)
        flat_page = screen.screen_companies(screen_companies_request=flat_req, limit=2)

        # 3. Mixed-period AND screen (single page: company 01 only).
        mixed_and_req = sdk.ScreenCompaniesRequest.from_dict(mixed_and_body)
        mixed_and_page = screen.screen_companies(screen_companies_request=mixed_and_req, limit=2)

        # 4. Mixed-period OR screen (two pages with identical POST body: 01, 02 then 03).
        mixed_or_req = sdk.ScreenCompaniesRequest.from_dict(mixed_or_body)
        mixed_or_pages = list(
            iterate_pages(
                screen.screen_companies,
                screen_companies_request=mixed_or_req,
                limit=2,
                max_pages=max_pages,
            )
        )

        # 5. Reusing the OR page-2 cursor after changing a pin must fail with HTTP 400 cursor_mismatch (0 credits).
        cursor_pin_change: dict[str, Any] | None = None
        page1_cursor = mixed_or_pages[0].next_cursor if mixed_or_pages else None
        if isinstance(page1_cursor, str):
            mutated_or = copy.deepcopy(mixed_or_body)
            mutated_or["sort"] = {"field": "is_total_revenue", "basis": "ttm", "direction": "desc"}
            try:
                screen.screen_companies(
                    screen_companies_request=sdk.ScreenCompaniesRequest.from_dict(mutated_or),
                    limit=2,
                    cursor=page1_cursor,
                )
            except sdk.ApiException as exc:
                problem = as_api_error(exc)
                assert problem is not None and problem.status == 400
                assert problem.code == "cursor_mismatch"
                headers = {k.lower(): v for k, v in (exc.headers or {}).items()}
                assert headers.get("x-credits-charged") in (None, "0"), "a refused request is never charged"
                assert problem.action == "edit" and not problem.retryable
                cursor_pin_change = refusal_of(problem.problem)
            else:
                raise AssertionError("Expected cursor reuse after pin change to fail with HTTP 400 cursor_mismatch")

        # 6. Mixed-period GET /v1/metrics/matrix comparison via MetricsApi.
        matrix_page = metrics.list_metrics_matrix(
            company=matrix_companies,
            basis="ttm",
            metrics="is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue",
        )

        # 7. Invalid depth-4: SDK rejects locally (ValueError). Exercise HTTP 400 separately.
        invalid_depth_rejected_locally = False
        try:
            sdk.ScreenCompaniesRequest.from_dict(invalid_depth_body)
        except ValueError:
            invalid_depth_rejected_locally = True
        assert invalid_depth_rejected_locally, "Python SDK must reject depth-4 where locally"

        depth_status, depth_credits, depth_problem = post_raw_screen(base_url, invalid_depth_body, api_key)
        assert depth_status == 400, f"expected 400, got {depth_status}"
        assert depth_credits in (None, "0"), f"a refused request is never charged, got {depth_credits}"
        assert depth_problem.get("code") == "invalid_parameter"

        # 8. Invalid mixed (filters + where): both keys stay on the wire -> HTTP 400 invalid_parameter.
        try:
            screen.screen_companies(
                screen_companies_request=sdk.ScreenCompaniesRequest.from_dict(invalid_mixed_body),
                limit=2,
            )
        except sdk.ApiException as exc:
            problem = as_api_error(exc)
            assert problem is not None and problem.status == 400
            assert problem.code == "invalid_parameter"
            headers = {k.lower(): v for k, v in (exc.headers or {}).items()}
            assert headers.get("x-credits-charged") in (None, "0"), "a refused request is never charged"
            invalid_mixed = refusal_of(problem.problem)
        else:
            raise AssertionError("Expected mixed filters + where to fail with HTTP 400")

        # 9. Effective duplicate projection on mixed request -> HTTP 400 invalid_parameter (0 credits).
        try:
            screen.screen_companies(
                screen_companies_request=sdk.ScreenCompaniesRequest.from_dict(invalid_duplicate_body),
                limit=2,
            )
        except sdk.ApiException as exc:
            problem = as_api_error(exc)
            assert problem is not None and problem.status == 400
            assert problem.code == "invalid_parameter"
            headers = {k.lower(): v for k, v in (exc.headers or {}).items()}
            assert headers.get("x-credits-charged") in (None, "0"), "a refused request is never charged"
            invalid_duplicate = refusal_of(problem.problem)
        else:
            raise AssertionError("Expected effective duplicate projection to fail with HTTP 400")

        # 10. Unrecognized pin basis ("default"): rejected locally by Python SDK and via raw HTTP 400 (0 credits).
        invalid_pin_rejected_locally = False
        try:
            sdk.ScreenCompaniesRequest.from_dict(invalid_pin_body)
        except ValueError:
            invalid_pin_rejected_locally = True
        assert invalid_pin_rejected_locally, "Python SDK must reject unrecognized basis 'default' locally"

        pin_status, pin_credits, pin_problem = post_raw_screen(base_url, invalid_pin_body, api_key)
        assert pin_status == 400, f"expected 400, got {pin_status}"
        assert pin_credits in (None, "0"), f"a refused request is never charged, got {pin_credits}"
        assert pin_problem.get("code") == "invalid_parameter"

    for page in [*grouped_pages, mixed_and_page, *mixed_or_pages]:
        for row in page.data:
            assert row.exchange, "Screen rows must carry a listed exchange"
            assert row.company.ticker, "Screen rows must carry a listed ticker"

    first_flags = grouped_pages[0].data[0].value_flags if grouped_pages and grouped_pages[0].data else None
    or_rows = [row for page in mixed_or_pages for row in page.data]
    row02 = next((row for row in or_rows if row.company.ticker == "SYN2"), None)
    row03 = next((row for row in or_rows if row.company.ticker == "SYN3"), None)

    return {
        "groupedPageCount": len(grouped_pages),
        "groupedTickers": [row.company.ticker or row.company.cik for page in grouped_pages for row in page.data],
        "terminalHasMore": grouped_pages[-1].has_more if grouped_pages else None,
        "flatTickers": [row.company.ticker or row.company.cik for row in flat_page.data],
        "firstRowValueFlags": first_flags,
        "mixedAndTickers": [row.company.ticker or row.company.cik for row in mixed_and_page.data],
        "mixedOrPageCount": len(mixed_or_pages),
        "mixedOrTickers": [row.company.ticker or row.company.cik for row in or_rows],
        "mixedOrTerminalHasMore": mixed_or_pages[-1].has_more if mixed_or_pages else None,
        "row02QuarterEnd": row02.period_ends.quarterly if row02 and row02.period_ends else None,
        "row02HasQuarterlyRevenue": ("is_total_revenue@quarterly" in row02.values) if row02 else None,
        "row03Margin": row03.values.get("ratio_net_margin_pct") if row03 else None,
        "cursorPinChangeCode": cursor_pin_change["code"] if cursor_pin_change else None,
        "matrixTickers": [row.company.ticker or row.company.cik for row in matrix_page.data],
        "invalidDepthRejectedLocally": invalid_depth_rejected_locally,
        "invalidDepthHttpCode": depth_problem["code"],
        "invalidMixedHttpCode": invalid_mixed["code"],
        "invalidDuplicateHttpCode": invalid_duplicate["code"],
        "invalidPinRejectedLocally": invalid_pin_rejected_locally,
        "invalidPinHttpCode": pin_problem["code"],
        "refusals": {
            "cursorPinChange": cursor_pin_change,
            "invalidDepth": refusal_of(depth_problem),
            "invalidMixed": invalid_mixed,
            "invalidDuplicate": invalid_duplicate,
            "invalidPin": refusal_of(pin_problem),
        },
    }


def start_stub_subprocess(extra_env: dict[str, str] | None = None) -> tuple[subprocess.Popen[str], str]:
    proc = subprocess.Popen(
        ["node", str(HERE / "stub-server.mjs")],
        stdout=subprocess.PIPE,
        stderr=None,  # inherit: an unread pipe could fill and block the stub; startup errors stay visible
        text=True,
        env={**os.environ, **(extra_env or {})},
    )
    assert proc.stdout is not None
    line = proc.stdout.readline().strip()
    if not line.startswith("STUB_URL="):
        proc.terminate()
        raise RuntimeError(f"Stub server failed to start: {line}")
    return proc, line.split("=", 1)[1]


def main() -> None:
    is_live = "--live" in sys.argv
    if is_live:
        api_key = os.environ.get("INVINITE_DATA_API_KEY")
        base_url = os.environ.get("INVINITE_DATA_API_BASE_URL", "https://api.data.invinite.com")
        if not api_key:
            print("Error: --live requires INVINITE_DATA_API_KEY (no key fallback).", file=sys.stderr)
            sys.exit(1)
        summary = run_py_screen_example(
            base_url,
            api_key=api_key,
            max_pages=MAX_PAGES,
            matrix_companies="AAPL,MSFT",
        )
        print(json.dumps({"mode": "live", **summary}, indent=2))
        return

    proc, stub_url = start_stub_subprocess()
    try:
        summary = run_py_screen_example(stub_url)
        print(json.dumps({"mode": "stub", **summary}, indent=2))
    finally:
        proc.terminate()
        proc.wait(timeout=5)


if __name__ == "__main__":
    main()
