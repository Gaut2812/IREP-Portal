# Screens 26 · Certificates (student), 27 · Certificates (parent), 28 · Certifications (college), and the 43 proof decision

**Sprint** S11. The student center uses the original portal routes, Trainer Approvals and Portfolio.
**Routes:** `/student/certificates` (26), `/parent/certificates` (27), `/college/certifications` (28), certificate items on `/trainer/approvals` (43).

## Links

| Link | Direction | What moves | Status |
| --- | --- | --- | --- |
| L10 | 26 ↔ 43 | External certificate proof up; the trainer's decision down | active |
| L32 | 26 → 27 | Read-only copy of verified certificates | active |
| L35 | all data → 28 | Counts, proof status and vouchers as aggregates | active (existing link, tested here too) |

**Release rule 5.1.4:** an external certificate shows as verified only after the trainer approves the proof.

## Student credential center

The overview counts earned records, proofs awaiting review, upcoming scheduled exams dated today or later, and external uploads. A credential can count in more than one category. Past exams stay scheduled with an unconfirmed result until the student submits evidence. The exam filter retains submissions and approved results. The all view shows an approved exam once as an earned credential.

The Add Certificate dialog collects a name, issuer, issue date, optional expiry, optional credential ID or verification URL and a private file. Students can attach award dates to exam evidence when available. Neither the scheduled date nor the upload time establishes an issue date.

The download endpoint renders an existing earned record. Course PDFs include the credential ID and a student-authenticated verification link. No course completion threshold is inferred. A trainer's approval confirms the evidence review. A student-supplied verification URL does not establish independent issuer verification.

Portfolio displays earned credentials automatically. Its public link follows the current public portfolio grant. Student recruitment preferences have a separate certificate opt-in, off by default even for existing profiles. Only eligible, actively shared profiles are visible to verified employers. Shared metadata includes title, issuer, dates, expiry and review status. Proof files, voucher codes, credential IDs and review notes stay private.

Migration `0056_credentials` adds nullable expiry and review history to certificates and a default-off sharing flag to recruitment profiles. Existing decisions are included when reading legacy records and saved with the next submission.

## Flow

1. The student adds an external certificate (name, issuer, date, optional credential ID or URL and expiry) with its proof, or uploads the result for a scheduled exam (an exam can carry an IREP-funded voucher).
   - Files must be a real PDF, PNG or JPEG (checked by signature and structural markers, then subject to the portal's upload controls) and at most 5 MB.
   - Files are stored through `services/storage.py` under the student's college and are never public.
   - Audited as `certificate_proof.submitted`; the student's batch trainers are notified.
2. The certificate is `pending_proof` and appears on 43 for the student's batch trainers (another batch's trainer gets 404). Opening the proof is a sensitive read and is audited (`certificate_proof.viewed`).
3. Approval requires an audited read of the current file by the deciding trainer. Rejection requires a note. The student can read the review history after resubmission.
   - Audited as `certificate_proof.decided`.
   - On approval the certificate becomes `earned` with a verify code. The student and the linked parents are notified (L32).
   - On rejection the student sees the note and can upload a new proof.
4. **27** shows only `earned` certificates and scheduled exams, without proof files, behind the parent-data consent (like 15 and 16).
5. **28** shows totals, earned by month, top issuers, earned by batch, the proof queue's status, the share of students with a certificate, and vouchers used out of issued. It has no names, files, credential ids or notes.

## Endpoints

| Method | Path | Role |
| --- | --- | --- |
| GET, POST | `/student/certificates` (POST is multipart: title, issuer, issued_on, credential_id, file) | student |
| GET | `/student/certificates/{id}/verify` | student, own status and review history |
| GET | `/student/certificates/{id}/download` | student, own earned PDF |
| POST | `/student/certificates/{id}/proof`; GET the same path (own file) | student |
| GET | `/trainer/certificates/{id}/proof` | trainer, own batches (audited) |
| POST | `/trainer/approvals/certificates/{id}` `{decision, note}` | trainer, own batches |
| GET | `/trainer/approvals` (now includes `certificate` items) | trainer |
| GET | `/parent/certificates?child_id=&lang=` | parent |
| GET | `/college/certifications?months=` | college_admin, placement_officer |

## Acceptance tests

- **API:**
  - L10 and L32: pending is invisible to the parent; the queue shows the proof; the trainer views it (audited); approval makes the certificate verified for the parent (Tamil label, no proof); notifications and audits are written.
  - A rejection needs a note and the student can resubmit; scheduled-exam proof with a voucher.
  - Guards: file type checked by its bytes, size limit, no future dates, roles, other batch and other college, parent consent.
  - L35: the college sees counts only.
- **E2E:** the student uploads, the trainer approves on 43, and the parent sees the certificate; the college tiles show no names; Tamil; role guard.
