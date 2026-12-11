"""The institution login, once an article's page asks for one (plan §5.4, layer 3). On the downloader it is
``d.login``: ``Login`` (login_steps.py), its parts built and its own steps from the article's page.

login_steps.py              Login: its parts; the article's page opened, the login from it, back on the article
login_flow.py               the login as a whole (LoginFlow): find the way in, choose the school, wait until the article opens
school_search.py            finding the school in an institution search: its name typed, its own entry clicked
choose_school.py            choosing the school on a chooser: select lists, federation links, the site's search
entry_finder.py             finding and opening the login's entry: the page's own, an access menu, SeamlessAccess
endings.py                  why the login cannot go on: the school refused it, no entry, a personal sign-in only
school_sign_in.py           the school's side: its certificate, attribute release, Pro's filled-in sign-in
publishers_without_route.py publishers with no login route for the school, remembered for half an hour
"""

from .login_steps import Login

__all__ = ["Login"]
