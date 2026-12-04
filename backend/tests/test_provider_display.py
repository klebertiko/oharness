"""providers/display.py: what the endpoint and the CLI may print of a stored endpoint."""
import pytest

from providers.display import mask_user_text, safe_endpoint


@pytest.mark.parametrize(
    ("raw", "shown"),
    [
        ("https://host.example/api;jsessionid=SECRET/v1", "https://host.example/api"),  # path parameters can carry a token
        ("https://host.example/hooks;key=SECRET", "https://host.example/hooks"),
        ("http://localhost:0/x", "http://localhost:0/x"),  # port 0 is a port: it is not dropped
        ("https://host.example:443/v1", "https://host.example:443/v1"),
    ],
)
def test_safe_endpoint_cuts_path_parameters_and_keeps_every_port(raw, shown):
    assert safe_endpoint(raw) == shown


@pytest.mark.parametrize(
    ("raw", "shown"),
    [
        ("reach me at ada@example.com please", "reach me at <email> please"),
        ("Ada.Lovelace+dev@Example.CO.UK", "<email>"),
        ("no at sign here", "no at sign here"),
        ("almost@not-a-tld", "almost@not-a-tld"),
        ("@missing-local.com", "@missing-local.com"),
    ],
)
def test_mask_user_text_replaces_emails(raw, shown):
    assert mask_user_text(raw) == shown


def test_mask_user_text_stays_linear_on_long_percent_runs():
    """Adversarial input that would stress a backtracking email regex (CodeQL py/polynomial-redos)."""
    hostile = "%" * 50_000 + "@" + "%" * 50_000 + ".com"
    out = mask_user_text(hostile)
    assert "<email>" not in out  # not a well-formed address; must still finish
    assert len(out) == len(hostile)
