# Projecder

Options on prediction markets. Pick a live Polymarket or Kalshi market and trade
European calls, puts, binary options and multi-leg strategies on its YES price,
quoted by an automated market maker.
Paper trading only: every browser gets a $10,000 simulated account.

## Run

```bash
npm install
npm run dev      # http://localhost:3000
```

No API keys are needed; both venues' market data endpoints are public.

## How it works

**Contracts.** The underlying is a market's YES price, between 0 and $1. A call
pays `max(price − strike, 0)` per contract at expiry and a put pays
`max(strike − price, 0)`. Binary options pay a flat $1: "above" if the price
finishes at or above the strike, "below" otherwise. Options are cash-settled against the venue's price at
the expiry time, or at the final 0/1 price if the market resolves first. Listed
expiries are the next top of the hour and UTC midnights about 1, 3, 7 and 30
days out. Trading stops 5 minutes before expiry.

**Pricing** (`lib/pricing.ts`). Black-Scholes does not fit a price bounded in
(0,1), so the model works on the log-odds: `logit(price)` follows a Brownian
motion, with the drift solved so that the price stays a martingale. Option
values are expectations of the payoff, computed by quadrature. Volatility is the
realised volatility of the log-odds over the past week.

**Market maker** (`lib/options.ts`). Quotes come from the model with the
volatility marked up to sell and down to buy. The maker also leans its
volatility with inventory, so prices rise on contracts traders are net long.

**Strategies** (`lib/strategies.ts`). Straddles, strangles, call spreads and
put spreads are packaged from the single contracts in a chain and traded from
one ticket. All legs fill in one transaction or none do.

**Accounts** (`lib/account.ts`). SQLite ledger in `data/app.db`. Buying costs
the ask; selling pays the bid. Written options are margined per market and
expiry: the account must hold the worst net payout across every possible
settlement price, so a spread locks only its true maximum loss and an account
can never go negative. Expired positions settle
the next time the portfolio loads.

**Screener** (`lib/screener.ts`, `/screener`). Prices every listed contract on
every market and searches them by text, derivative type (calls, puts, binary
above, binary below, straddles, strangles, call spreads, put spreads), product type (politics, economics, crypto, sports and so
on), venue, expiry, moneyness and price. Product types come from Polymarket
tags and Kalshi event categories, mapped onto one shared list.

**Market data** (`lib/venues.ts`). Polymarket Gamma and CLOB APIs, and the
Kalshi trade API, with short in-memory caches.

## Limits

- Settlement is lazy (on portfolio load), not run by a scheduler.
- The SQLite file is local, so this needs a host with a persistent disk.
- The market maker does not hedge on the underlying venue.
