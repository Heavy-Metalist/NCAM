# NCAM privacy notice · draft for operator review

Before launch, identify the operator, contact channel, legal basis, applicable
rights and complaint route, international processing arrangements and backup
retention. EU D1 storage alone does not establish GDPR compliance.

## What happens at sign-in

NCAM requests Discord's identify permission. Discord returns your account
ID and may also return profile information. During sign-in the Worker uses
your verified ID and a private secret to calculate a stable account key
using HMAC-SHA256. It discards the raw ID, profile, access token and refresh
token after processing. NCAM does not request email or access to servers,
messages or friends. We do not collect passwords or telephone numbers.

The application database stores the account key for matching sessions
and registrations. It does not store raw Discord user IDs. The operator's
own Discord ID is separately configured as an encrypted Worker secret to
identify the sole owner. The application does not log raw IDs or return
the account key through the browser or administration APIs.

## What we retain

These records are **pseudonymous personal data**. The stable key links your
visits. Someone with the secret and a candidate Discord ID could match it
to a stored key. A Minecraft username may itself identify you.

Registration stores the key, a random internal account identifier, your
self-reported Minecraft username, approval status, permissions and record
revision and change time. Registration does not prove Minecraft ownership.
The owner sees usernames, statuses and permissions. Account records remain
until you or the owner delete them or a request is rejected. Revoking access
removes grants and returns the account to Pending.

Secure first-party cookies support sign-in and sessions. The flow cookie
expires after five minutes. Session records include a token digest, account
key and expiry times even if you have not registered. Sessions end after
30 minutes of inactivity, 12 hours at most, or earlier on logout, a new
sign-in or access changes. The service uses one-minute counters with
temporary salted address hashes for abuse prevention. Raw addresses are
not stored in the application database. Administrative and deletion events
record an action and timestamp for 30 days. Expired operational records are
removed in batches during requests, so physical removal may lag during quiet
periods. Provider recovery copies can persist under separate retention terms.

Choose **Delete my account** while signed in to remove registration, grants
and active sessions. An owner may also delete an account. Signing in again
with the same Discord ID and service secret produces the same key. It does
not restore the deleted registration or permissions. If you cannot sign in,
contact the operator through the verified channel to be specified before
launch. Never send a password, OAuth code or session cookie.

Cloudflare processes requests and hosts the service. Discord handles its
own sign-in service. Review both providers' terms before opening registration.
