# Connect a real charger

For a charger that speaks OCPP 1.6J, such as the EVGO 22 kW AC charger (one Type 2 plug).

For a first test, no server is needed: the kit in `tools/local-test` runs everything on one computer on the
charger's Wi-Fi or LAN and shows these settings filled in. The rest of this page is for an online server.

## Before you start

1. The API, the OCPP gateway and the console must be on a server the charger can reach over the
   internet. The gateway needs a domain name with a TLS certificate, for example
   `wss://ocpp.evgo.in/ocpp`. Set `OCPP_PUBLIC_URL` to it.
2. The API must run with `CHARGER_CONTROL=gateway`, and the gateway with `CORE_API_URL` and the same
   `GATEWAY_API_KEY` as the API.
3. Whatever sits in front of the gateway must keep WebSocket connections open for longer than the
   heartbeat interval (300 s by default; `HEARTBEAT_INTERVAL_SEC` changes it).

## Settings on the charger

Add the charger in the console first. It shows the address and a password, once.

| Setting | Value |
| --- | --- |
| Central system URL | the address from the console, for example `wss://ocpp.evgo.in/ocpp/<charger ID>` |
| Charge point ID | the charger ID from the console, exactly the same, in capitals |
| Protocol | OCPP 1.6 JSON (`ocpp1.6`) |
| Security profile | 2 (TLS with a password) |
| Password (`AuthorizationKey`) | the password from the console |
| `MeterValueSampleInterval` | 30 seconds. With 0 the app shows no live energy and cannot stop at the paid amount |
| `MeterValuesSampledData` | `Energy.Active.Import.Register,Power.Active.Import` |
| `StopTransactionOnEVSideDisconnect` | true |
| `ConnectionTimeOut` | 45 seconds, the time the app waits for the cable |
| `LocalAuthorizeOffline`, `AllowOfflineTxForUnknownId` | false, so an unknown card cannot start a free charge while offline |

Some chargers add the charge point ID to the URL themselves. Then enter the URL without it.

## Test on site

Run the gateway with `OCPP_LOG=1` to see every message.

1. The console shows the charger online, with its make and model.
2. Plug in: the app shows "Cable plugged in". Start from the app: power flows.
3. The app's kWh follows the charger's own display. Stop: the bill matches the display.
4. Start again and pull the cable. Then again with the emergency stop. Both are billed by themselves.
5. Start again and unplug the network for two minutes. Charging carries on, and the app catches up.
6. Tap an RFID card: it is refused.
