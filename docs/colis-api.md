# Colis API

Upgrade the `system_confirmation` Odoo module after deploying these changes.

`GET /api/colis` returns JSON for **active** parcels of the origin assigned
to the bearer token. It does not accept an origin selector: an `origin` query
parameter cannot grant access to another origin. The shared `/create_package`
token is not valid here. A token grants read access across all companies that
use its origin; use distinct origins if company isolation is required.

## Provision a token

An Odoo administrator can run the following in the Odoo shell for the correct
database, replacing `ORIGIN_ID` with the existing origin's numeric ID:

```python
import hashlib, secrets
origin = env["system.confirmation.origin"].browse(ORIGIN_ID).exists()
assert len(origin) == 1
token = secrets.token_urlsafe(32)
key = "system_confirmation.colis_api_token." + hashlib.sha256(token.encode("ascii")).hexdigest()
env["ir.config_parameter"].sudo().set_param(key, str(origin.id))
env.cr.commit()
print("Send this token securely to the origin; it cannot be recovered:", token)
print("Record this parameter key for revocation:", key)
```

Use a separate token for each recipient; never commit it or place it in a URL.
Store the token in a secret manager. The database stores only its SHA-256 hash
in the parameter key, and the origin ID as the value. To revoke a token,
delete that parameter in Settings → Technical → System Parameters, or run
`env["ir.config_parameter"].sudo().set_param(key, False)` and commit in the
Odoo shell. To rotate, create a new token and revoke the old one. Admins with
system-parameter access can change token mappings. Use HTTPS and configure
the reverse proxy to avoid logging Authorization headers and to rate-limit
requests. If the host serves several Odoo databases, configure its dbfilter so
the host selects the intended database.

## Request

```sh
curl --header "Authorization: Bearer $COLIS_TOKEN" \
  "https://example.com/api/colis?limit=50&offset=0"
```

- `limit`: 1–100, default 50. `offset`: 0–2147483647, default 0.
- Ordered by descending parcel ID. While records are added or archived,
  offset-based pages may shift; repeat a full scan when consistency matters.
- `200`: JSON below. `401`: missing, malformed, unknown or revoked token.
  `400`: invalid pagination. Responses have `Cache-Control: no-store`.
- Product prices are the order's online unit price and line subtotal;
  `amount` is the parcel amount, which need not equal the sum of subtotals.
  Cost prices and margins are not returned. Client details reflect the
  currently linked client and may change across that client's parcels.

```json
{
  "origin": "Hirafi",
  "limit": 50,
  "offset": 0,
  "has_more": false,
  "colis": [{
    "id": 123, "name": "COLIS00123", "date": "2026-12-02",
    "status": "draft", "delivery_status": "Brouillon",
    "tracking_number": null, "amount": 240.0, "shipping_cost": 35.0,
    "currency": "MAD",
    "client": {"name": "Client", "telephone": "0600000000", "address": "Address", "city": "Casablanca"},
    "products": [{"id": 12, "name": "Product", "reference": "SKU", "quantity": 2.0, "unit": "Units", "unit_price": 120.0, "subtotal": 240.0}]
  }]
}
```

`client` is `null` if no client is linked; other optional text values are
empty strings or null as shown by the endpoint. To save the JSON to a file,
add `--output colis.json` to the curl command.
