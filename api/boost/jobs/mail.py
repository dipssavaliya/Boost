"""Optional email for notifications. Without SMTP settings, nothing is sent and nothing breaks."""

import logging
import smtplib
from email.message import EmailMessage

from ..common.language import word
from ..config import get_settings

log = logging.getLogger("boost.mail")
FOOTER = 'You get these emails because you turned on "Also send by email" in Boost. You can turn it off in Settings.'


def send(
    to: str,
    subject: str,
    text: str,
    link: str | None = None,
    language: str = "en",
    footer: bool = True,
    reply_to: str | None = None,
) -> bool:
    """Sends one email. `subject` and `text` are already in `language`."""
    settings = get_settings()
    if not settings.email_ready or not to:
        return False
    msg = EmailMessage()
    msg["From"] = settings.mail_from
    msg["To"] = to
    msg["Subject"] = subject
    if reply_to:
        msg["Reply-To"] = reply_to
    body = text
    if link:
        body += "\n\n" + word("Open it in Boost: {link}", language).format(link=f"{settings.app_url.rstrip('/')}{link}")
    if footer:
        body += "\n\n" + word(FOOTER, language)
    msg.set_content(body)
    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20) as smtp:
            smtp.starttls()
            if settings.smtp_user:
                smtp.login(settings.smtp_user, settings.smtp_password)
            smtp.send_message(msg)
        return True
    except (OSError, smtplib.SMTPException):
        log.warning("Email could not be sent")
        return False
