"""What a site's own step of the institution login may use of the login (plan §5.4.4): the ``login`` given to the five
adapter hooks that do such a step for their publisher, each held to its own few operations (``HOOK_OPERATIONS``,
checked over the adapters by ``test_architecture.py``):

- ``choose_institution`` (Atypon, Thieme: the site's own federation list): the page's federation choice and noting
  it made, so the login does not choose the federation again on that page;
- ``fill_institution_search`` (IEEE, Annual Reviews: the site's own search box): clearing it before typing and the
  result selectors, as the shared school search does;
- ``open_institution_entry`` (Atypon, Sage: the site's own institution entry): the login's rule for an entry it may
  open;
- ``complete_login`` and ``ensure_login`` (OUP, whose institution login is its own run of pages): choosing the school,
  the school's side of the login, the login from the current page, and its waits on the page, a verification and the
  user.

Each operation is read from the login's parts when used, so a test's stand-in on a part applies here too."""

from __future__ import annotations

from typing import Any

#: The operations each login hook may use (a publisher's own run of login pages: the last two).
_OWN_LOGIN_RUN = frozenset({"select_institution", "school_side_steps", "complete_login_from_current_page",
                  "wait_past_redirect_page", "wait_for_challenge", "login_wait_budget", "check_user_decision",
                  "set_login_attention", "user_away", "wait_ran_out"})
HOOK_OPERATIONS = {
    "choose_institution": frozenset({"federation_choice_page", "federation_chosen"}),
    "fill_institution_search": frozenset({"clear_before_typing", "institution_result_selectors"}),
    "open_institution_entry": frozenset({"manual_institution_target_allowed"}),
    "complete_login": _OWN_LOGIN_RUN,
    "ensure_login": _OWN_LOGIN_RUN,
}


class LoginForAdapters:
    """The login's operations an adapter's login hook may use (see the module); built by ``Login``."""

    def __init__(self, login: Any) -> None:
        self._login = login

    # --- The site's own chooser, search box and entry (ChooseSchool, SchoolSearch)

    @property
    def federation_choice_page(self) -> Any:
        """ChooseSchool's: this page, when the school's federation may be chosen in its list now."""
        return self._login.choose_school.federation_choice_page

    @property
    def federation_chosen(self) -> Any:
        """ChooseSchool's: record that the program chose the federation on this page."""
        return self._login.choose_school.federation_chosen

    @property
    def clear_before_typing(self) -> Any:
        """SchoolSearch's: what is answered before the school's name is typed (a cookie banner over the box)."""
        return self._login.school_search.clear_before_typing

    @property
    def institution_result_selectors(self) -> Any:
        """SchoolSearch's: the result entries' selectors, built from the configured school's name."""
        return self._login.school_search.institution_result_selectors

    @property
    def manual_institution_target_allowed(self) -> Any:
        """SchoolSearch's: whether the login may open this address as the school's entry."""
        return self._login.school_search.manual_institution_target_allowed

    # --- A publisher's own run of login pages (OUP)

    @property
    def select_institution(self) -> Any:
        """ChooseSchool's: choose the school on this page's chooser."""
        return self._login.choose_school.select_institution

    @property
    def school_side_steps(self) -> Any:
        """SchoolSignIn's: what the program does on the school's side (attribute release, terms, Pro's sign-in)."""
        return self._login.school_sign_in.school_side_steps

    @property
    def complete_login_from_current_page(self) -> Any:
        """The login from the page it is on now."""
        return self._login.complete_login_from_current_page

    @property
    def wait_past_redirect_page(self) -> Any:
        """The waits': past a page that only redirects."""
        return self._login.waits.navigation.wait_past_redirect_page

    @property
    def wait_for_challenge(self) -> Any:
        """The waits': a verification on the page, passed or not."""
        return self._login.waits.verification.wait_for_challenge

    @property
    def login_wait_budget(self) -> Any:
        """The waits': the login's wait on the user with its deadline (a context manager)."""
        return self._login.waits.user_requests.login_wait_budget

    @property
    def check_user_decision(self) -> Any:
        """The waits': apply a button the user pressed in the progress window for this paper."""
        return self._login.waits.user_requests.check_user_decision

    @property
    def set_login_attention(self) -> Any:
        """The waits': tell the user what the login waits for them to do."""
        return self._login.waits.user_requests.set_login_attention

    @property
    def user_away(self) -> Any:
        """The waits': whether the user seems away (the waits are shorter then)."""
        return self._login.waits.user_requests.user_away

    @property
    def wait_ran_out(self) -> Any:
        """The waits': record that a wait on the user ran out."""
        return self._login.waits.deadlines.wait_ran_out
