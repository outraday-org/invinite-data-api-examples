# Insider Holdings and Trades

A planned web and terminal example for two questions: What did an insider
report buying or selling, and what is their latest **reported** position?

## First workflow

Pick an issuer and load recent [insider trades](https://data.invinite.com/docs/get--_v1_insider-trades).
Select a confirmed purchase or sale. Show the reporting owner, role, trade
date, filing time, shares, reported price, direct or indirect ownership,
and link to the original SEC filing. Open the issuer and owner's latest
[reported positions](https://data.invinite.com/docs/get--_v1_insider-positions)
as a separate, dated view. For the first recording, use two documented filings:
a priced purchase or sale and a non-sale disposal such as a tax withholding.

- Keep issuer and owner CIK, security and ownership scope separate. Use the
  transaction code, security type and footnotes to distinguish purchases and
  sales from grants, exercises, gifts and tax withholding. Display the plan
  flag when supplied and show unknown as unknown. Do not infer motive.
- Calculate trade value only from compatible reported shares and prices. Keep
  transaction date and filing date separate. Recheck amendments and jointly
  reported rows before counting or adding trades.
- A transaction is movement. A line from
  [insider holdings](https://data.invinite.com/docs/get--_v1_insider-holdings)
  is a reported holding without a transaction on that line. A position is a
  dated latest reported balance. Do not sum those observations or present
  them as a live portfolio. Keep share classes, derivatives and direct or
  indirect positions distinct.
- Open the [position observations](https://data.invinite.com/docs/get--_v1_insider-positions_%7Bid%7D_observations)
  of a position in the list and page on with `next_cursor`. If a cursor is
  refused, reload the list before continuing. Show uncertainty when a later
  movement has no confirmed closing balance.

## What to build

1. Browser view for issuer and owner selection, a trade list with source links,
   and a separate reported positions panel with observation drilldown.
2. Terminal view of the same selected trades and positions, with two clearly
   labeled tables and a source link. Reuse the same display and classification
   rules for both views.
3. Reproducible walkthrough with sourced examples and a clear no-data or
   partial-coverage state. Record a clip that goes from a purchase or sale
   to the original filing, then opens the latest reported position.

Use documented Data API operations and keep real keys in ignored local
configuration. Check the original filings for the public demo. The example
does not send alerts or place trades.
