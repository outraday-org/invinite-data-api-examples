"""Manual incremental update of a local metrics CSV without `load_bulk`.

For readers implementing the update loop in another language or storing rows in
a database (DuckDB, Postgres, SQLite) instead of using the Python SDK's `load_bulk`.

The seven points of the Invinite bulk metrics update contract:
1. What you send: `update_of` = the `export_id` of the last export you applied to
   your file. Send only `dataset`, `update_of`, and optionally `format` / `max_credits`;
   the server reuses the base export's columns, basis, companies, and `include_delisted`.
2. What you get: a file with ONLY the rows that changed since that export, never
   the whole universe. `kind` is `"update"` and the file name starts with
   `invinite-metrics-changes-`. It can have zero data rows.
3. Whole rows: every changed company arrives as its complete row with every column
   of your file, never a cell-level diff.
4. How to apply: the first column is `change`.
   - `upsert`: replace the row with the same `cik`, or append it when `cik` is new.
   - `remove`: delete the row with that `cik` (company left the universe or was
     delisted when `include_delisted=false`); its value cells are empty; removing
     a `cik` you do not have is a no-op.
   Order does not matter, and each `cik` appears at most once.
5. How to go on: save the new `export_id` and send it as `update_of` next time.
   Even if you skipped days or weeks, send the id of the last export you APPLIED;
   the update covers everything since. Applying the same update twice is harmless.
6. What it costs: 1 credit per 1,000 values of the `upsert` rows (rows x columns),
   minimum 5. Zero `upsert` rows = 0 credits. `remove` rows are free.
7. Its limits: only for today's values (never `as_of` or `from`/`to`). The named
   export must be yours, `metrics`, finished, and at most 60 days old (else 400
   `update_base_unusable`, and you order a new full export). Price-based fields
   (market, valuation, profile, dividend) change almost every trading day, so keep
   them in a separate small full export.

Runs against the local offline stub by default using the shared round-trip vector
(`is_total_revenue`, `is_diluted_eps`). Pass `--live` with `INVINITE_DATA_API_KEY`
only when explicitly authorized. Never prints signed download URLs.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import sys
import tempfile
import time
import urllib.request
import uuid
from pathlib import Path
from typing import Any

import invinite_data_api as sdk
import pandas as pd
from invinite_data_api.errors import as_api_error

from py_screen import start_stub_subprocess

DEFAULT_COLUMNS = ["is_total_revenue", "is_diluted_eps"]
DEFAULT_MAX_CREDITS = 500
STRING_IDENTITY_COLS = (
    "cik",
    "ticker",
    "name",
    "exchange",
    "sector",
    "industry",
    "currency",
    "period_end_ttm",
    "period_end_annual",
    "period_end_quarterly",
    "value_flags",
)


class CreditLimitExceeded(RuntimeError):
    """Raised when a finished export exceeds the caller's `max_credits` ceiling."""


def state_path_for(csv_path: Path) -> Path:
    return Path(f"{csv_path}.state.json")


def _read_csv_with_string_ciks(source: Path | bytes) -> pd.DataFrame:
    """Read a bulk CSV keeping `cik` and other identity columns as strings."""
    buf: Any = io.BytesIO(source) if isinstance(source, bytes) else source
    header_cols = list(pd.read_csv(buf, nrows=0).columns)
    dtypes = {col: "string" for col in header_cols if col in STRING_IDENTITY_COLS or col == "change"}
    if isinstance(source, bytes):
        buf = io.BytesIO(source)
    df = pd.read_csv(buf, dtype=dtypes, keep_default_na=False)
    if "cik" in df.columns:
        df["cik"] = df["cik"].astype("string")
    return df


def _download_presigned(url: str, expected_sha256: str | None) -> bytes:
    """Download a presigned URL without sending API Authorization headers, then verify SHA-256."""
    req = urllib.request.Request(url, headers={"Accept": "*/*"}, method="GET")
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = resp.read()
    if expected_sha256:
        actual = hashlib.sha256(data).hexdigest()
        if actual != expected_sha256.lower():
            raise RuntimeError(f"SHA-256 mismatch: expected {expected_sha256}, got {actual}")
    return data


def _poll_until_ready(
    bulk_api: sdk.BulkDataApi,
    job: Any,
    *,
    poll_interval: float = 0.05,
    max_wait: float = 120.0,
) -> tuple[Any, Any]:
    """Poll `get_bulk_export` until `ready` (or raise on failure/timeout)."""
    download = getattr(job, "download", None)
    deadline = time.monotonic() + max_wait
    while job.status in ("queued", "running"):
        if time.monotonic() >= deadline:
            raise TimeoutError(f"Bulk export {job.export_id} did not finish within {max_wait}s")
        time.sleep(poll_interval)
        job = bulk_api.get_bulk_export(export_id=job.export_id)
        download = None
    if job.status != "ready":
        raise RuntimeError(f"Bulk export {job.export_id} ended with status={job.status!r} ({job.error_code!r})")
    return job, download


def _fetch_export_bytes(
    bulk_api: sdk.BulkDataApi,
    job: Any,
    download: Any,
    *,
    max_credits: int | None,
) -> bytes | None:
    """Honor `max_credits` AFTER polling, then obtain a download ticket and fetch bytes."""
    # No-op update: 0 upserts and 0 removals — no download needed, 0 credits.
    if job.kind == "update" and (job.changed_rows or 0) == 0 and (job.removed_rows or 0) == 0:
        return None

    # Honor max_credits ceiling AFTER polling, before requesting a billable download link.
    if max_credits is not None and job.credits is not None and job.credits > max_credits:
        raise CreditLimitExceeded(
            f"Export {job.export_id} costs {job.credits} credits, exceeding max_credits={max_credits}"
        )

    if download is None:
        try:
            download = bulk_api.get_bulk_export_download(
                export_id=job.export_id,
                max_credits=max_credits,
            )
        except sdk.ApiException as exc:
            problem = as_api_error(exc)
            if problem is not None and (problem.status == 409 or problem.code == "conflict"):
                raise CreditLimitExceeded(problem.detail or str(exc)) from exc
            raise

    return _download_presigned(download.url, download.sha256 or job.sha256)


def fetch_initial_full_export(
    client: sdk.ApiClient,
    *,
    csv_path: Path,
    columns: list[str] = DEFAULT_COLUMNS,
    basis: str = "ttm",
    max_credits: int | None = DEFAULT_MAX_CREDITS,
    poll_interval: float = 0.05,
) -> dict[str, Any]:
    """Order and save an initial full metrics export + its `export_id` state file."""
    bulk_api = sdk.BulkDataApi(client)
    req_body: dict[str, Any] = {
        "dataset": "metrics",
        "columns": list(columns),
        "basis": basis,
        "format": "csv",
    }
    if max_credits is not None:
        req_body["max_credits"] = max_credits

    job = bulk_api.create_bulk_export(
        create_bulk_export_request=sdk.CreateBulkExportRequest.from_dict(req_body),
        idempotency_key=str(uuid.uuid4()),
    )
    job, download = _poll_until_ready(bulk_api, job, poll_interval=poll_interval)
    raw_bytes = _fetch_export_bytes(bulk_api, job, download, max_credits=max_credits)
    assert raw_bytes is not None

    csv_path.parent.mkdir(parents=True, exist_ok=True)
    csv_path.write_bytes(raw_bytes)
    state_path_for(csv_path).write_text(
        json.dumps({"export_id": job.export_id, "snapshot_at": str(job.snapshot_at)}, indent=2) + "\n",
        encoding="utf-8",
    )
    df = _read_csv_with_string_ciks(csv_path)
    return {
        "kind": job.kind,
        "export_id": job.export_id,
        "credits": int(job.credits or 0),
        "row_count": len(df),
    }


def apply_update_by_cik(base_df: pd.DataFrame, update_df: pd.DataFrame) -> tuple[pd.DataFrame, int, int]:
    """Apply an update DataFrame to `base_df` by `cik` in the 3 contract steps.

    Step 1: Drop rows in `base_df` whose `cik` is removed or replaced by an `upsert`.
    Step 2: Append all `upsert` rows (without the leading `change` column).
    Step 3: Sort deterministically by `cik` (10-digit string).
    """
    if "change" not in update_df.columns or update_df.columns[0] != "change":
        raise ValueError("Update CSV must start with the 'change' column")

    data_cols = [c for c in update_df.columns if c != "change"]
    if list(base_df.columns) != data_cols:
        raise ValueError(f"Header mismatch: base={list(base_df.columns)!r} vs update={data_cols!r}")

    removals = update_df.loc[update_df["change"] == "remove"]
    upserts = update_df.loc[update_df["change"] == "upsert", data_cols]

    # Step 1: Delete every CIK that is either removed or being replaced by an upsert.
    affected_ciks = set(removals["cik"].astype(str)) | set(upserts["cik"].astype(str))
    kept = base_df.loc[~base_df["cik"].astype(str).isin(affected_ciks)]

    # Step 2: Append the complete replacement / new rows.
    merged = pd.concat([kept, upserts], ignore_index=True)

    # Step 3: Sort by 10-digit string CIK so the file is deterministic.
    merged["cik"] = merged["cik"].astype("string")
    merged = merged.sort_values("cik", kind="mergesort").reset_index(drop=True)
    return merged, len(upserts), len(removals)


def apply_incremental_update(
    client: sdk.ApiClient,
    *,
    csv_path: Path,
    max_credits: int | None = DEFAULT_MAX_CREDITS,
    poll_interval: float = 0.05,
) -> dict[str, Any]:
    """Read saved `export_id`, request `update_of`, and apply the delta to `csv_path`."""
    state_file = state_path_for(csv_path)
    state = json.loads(state_file.read_text(encoding="utf-8"))
    base_export_id = str(state["export_id"])

    bulk_api = sdk.BulkDataApi(client)
    req_body: dict[str, Any] = {
        "dataset": "metrics",
        "update_of": base_export_id,
        "format": "csv",
    }
    if max_credits is not None:
        req_body["max_credits"] = max_credits

    job = bulk_api.create_bulk_export(
        create_bulk_export_request=sdk.CreateBulkExportRequest.from_dict(req_body),
        idempotency_key=str(uuid.uuid4()),
    )
    job, download = _poll_until_ready(bulk_api, job, poll_interval=poll_interval)
    upd_bytes = _fetch_export_bytes(bulk_api, job, download, max_credits=max_credits)

    changed_rows = int(job.changed_rows or 0)
    removed_rows = int(job.removed_rows or 0)
    credits_used = int(job.credits or 0)

    if upd_bytes is None:
        # No-op update: keep the CSV untouched and advance the saved export_id.
        state_file.write_text(
            json.dumps({"export_id": job.export_id, "snapshot_at": str(job.snapshot_at)}, indent=2) + "\n",
            encoding="utf-8",
        )
        base_df = _read_csv_with_string_ciks(csv_path)
        return {
            "kind": job.kind,
            "export_id": job.export_id,
            "update_of": base_export_id,
            "changed_rows": 0,
            "removed_rows": 0,
            "credits": credits_used,
            "row_count": len(base_df),
            "noop": True,
        }

    base_df = _read_csv_with_string_ciks(csv_path)
    update_df = _read_csv_with_string_ciks(upd_bytes)
    if len(update_df) == 0:
        state_file.write_text(
            json.dumps({"export_id": job.export_id, "snapshot_at": str(job.snapshot_at)}, indent=2) + "\n",
            encoding="utf-8",
        )
        return {
            "kind": job.kind,
            "export_id": job.export_id,
            "update_of": base_export_id,
            "changed_rows": 0,
            "removed_rows": 0,
            "credits": credits_used,
            "row_count": len(base_df),
            "noop": True,
        }

    merged_df, applied_upserts, applied_removals = apply_update_by_cik(base_df, update_df)
    merged_df.to_csv(csv_path, index=False, lineterminator="\n")
    state_file.write_text(
        json.dumps({"export_id": job.export_id, "snapshot_at": str(job.snapshot_at)}, indent=2) + "\n",
        encoding="utf-8",
    )
    return {
        "kind": job.kind,
        "export_id": job.export_id,
        "update_of": base_export_id,
        "changed_rows": changed_rows if job.changed_rows is not None else applied_upserts,
        "removed_rows": removed_rows if job.removed_rows is not None else applied_removals,
        "credits": credits_used,
        "row_count": len(merged_df),
        "noop": False,
    }


def run_manual_update_demo(
    base_url: str,
    *,
    api_key: str = "invd_local_stub",
    csv_path: Path,
    max_credits: int | None = DEFAULT_MAX_CREDITS,
    extra_steps: bool = True,
    poll_interval: float = 0.05,
) -> dict[str, Any]:
    """Run Full A -> Update U (and optionally no-op + removal-only) without `load_bulk`."""
    config = sdk.Configuration(host=base_url, access_token=api_key)
    with sdk.ApiClient(config) as client:
        initial = fetch_initial_full_export(
            client,
            csv_path=csv_path,
            columns=DEFAULT_COLUMNS,
            max_credits=max_credits,
            poll_interval=poll_interval,
        )
        first_update = apply_incremental_update(
            client,
            csv_path=csv_path,
            max_credits=max_credits,
            poll_interval=poll_interval,
        )
        result: dict[str, Any] = {
            "initial": initial,
            "update": first_update,
            "ciks_after_update": _read_csv_with_string_ciks(csv_path)["cik"].tolist(),
        }
        total_credits = initial["credits"] + first_update["credits"]
        if extra_steps:
            noop_update = apply_incremental_update(
                client,
                csv_path=csv_path,
                max_credits=max_credits,
                poll_interval=poll_interval,
            )
            removal_only = apply_incremental_update(
                client,
                csv_path=csv_path,
                max_credits=max_credits,
                poll_interval=poll_interval,
            )
            result["noop_update"] = noop_update
            result["removal_only_update"] = removal_only
            result["ciks_after_removal_only"] = _read_csv_with_string_ciks(csv_path)["cik"].tolist()
            total_credits += noop_update["credits"] + removal_only["credits"]
        result["total_credits"] = total_credits
        return result


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Manual incremental metrics update without load_bulk.")
    parser.add_argument("--live", action="store_true", help="Call the live API (requires INVINITE_DATA_API_KEY).")
    parser.add_argument("--csv-path", type=Path, default=None, help="Path for the local metrics CSV.")
    parser.add_argument("--max-credits", type=int, default=DEFAULT_MAX_CREDITS, help="Credit ceiling per export.")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    args = _parse_args(argv)
    if args.live:
        api_key = os.environ.get("INVINITE_DATA_API_KEY")
        base_url = os.environ.get("INVINITE_DATA_API_BASE_URL", "https://api.data.invinite.com")
        if not api_key:
            print("Error: --live requires INVINITE_DATA_API_KEY (no key fallback).", file=sys.stderr)
            sys.exit(1)
        csv_path = args.csv_path or (Path(tempfile.mkdtemp(prefix="invinite_manual_")) / "metrics.csv")
        try:
            summary = run_manual_update_demo(
                base_url,
                api_key=api_key,
                csv_path=csv_path,
                max_credits=args.max_credits,
                extra_steps=False,
                poll_interval=1.0,
            )
        except CreditLimitExceeded as exc:
            print(f"Refused before download (max_credits ceiling): {exc}", file=sys.stderr)
            sys.exit(2)
        print(json.dumps({"mode": "live", **summary}, indent=2))
        return

    proc, stub_url = start_stub_subprocess()
    try:
        with tempfile.TemporaryDirectory(prefix="invinite_manual_stub_") as tmp:
            csv_path = args.csv_path or (Path(tmp) / "metrics.csv")
            summary = run_manual_update_demo(
                stub_url,
                csv_path=csv_path,
                max_credits=args.max_credits,
                extra_steps=True,
            )
        print(json.dumps({"mode": "stub", **summary}, indent=2))
    finally:
        if proc.stdout is not None:
            proc.stdout.close()
        proc.terminate()
        proc.wait(timeout=5)


if __name__ == "__main__":
    main()
