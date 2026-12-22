# Demo Aadhaar records

`demo_aadhaar.csv` stands in for the Aadhaar check, because a real link to UIDAI needs a licence from UIDAI. This file is **not** connected to UIDAI.

- All 60 people are made up.
- Every 12-digit number fails the Verhoeff check digit that real Aadhaar numbers pass, so none of them can be a real Aadhaar number.
- Only the last 4 digits of a mobile number are kept.
- Sign-up accepts any well-formed 12-digit number after a short check. Numbers from this file also fill in the farmer's name.

| Column | Meaning |
|---|---|
| aadhaar_number | 12 digits, first digit 2–9 |
| name | name as printed on the card |
| gender | M or F |
| date_of_birth | YYYY-MM-DD |
| mobile_last4 | last 4 digits of the linked mobile |
| district, state | address |

To try it, sign up with a number from the file, for example `3588 1399 8698` (Ramesh Gowda, Mandya). One Aadhaar number can be linked to one account only.
