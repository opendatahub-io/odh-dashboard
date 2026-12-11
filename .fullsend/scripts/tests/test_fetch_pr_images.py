"""Unit tests for .fullsend/scripts/fetch_pr_images.py.

No network calls, no tokens. Run:
  python3 .fullsend/scripts/tests/test_fetch_pr_images.py -v
"""

import contextlib
import email.message
import importlib.util
import io
import json
import re
import struct
import sys
import tarfile
import tempfile
import time
import unittest
import unittest.mock
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SPEC = importlib.util.spec_from_file_location(
    "fetch_pr_images", ROOT / ".fullsend/scripts/fetch_pr_images.py"
)
images = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = images
SPEC.loader.exec_module(images)

ATTACHMENT = "https://github.com/user-attachments/assets/"

# Container prefixes for the video fixtures. Detection reads headers only.
MP4 = b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2avc1mp41" + b"\x00" * 32
MOV = b"\x00\x00\x00\x14ftypqt  \x00\x00\x00\x00qt  " + b"\x00" * 32
HEIC = b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic" + b"\x00" * 16
WEBM = (
    b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\xf7\x81\x01"
    b"\x42\xf2\x81\x04\x42\xf3\x81\x08\x42\x82\x84webm"
    b"\x42\x87\x81\x02\x42\x85\x81\x02"
) + b"\x00" * 8
MKV = WEBM.replace(b"webm", b"matroska", 1)
AVI = b"RIFF" + b"\x00\x00\x00\x00" + b"AVI " + b"\x00" * 16
MPEG = b"\x00\x00\x01\xba" + b"\x00" * 16
# One full probe window that starts with a valid container header.
MP4_PROBE_WINDOW = MP4 + b"\x00" * (images.VIDEO_PROBE_BYTES - len(MP4))


def png_bytes(width=10, height=20, payload=b""):
    return (
        b"\x89PNG\r\n\x1a\n"
        + struct.pack(">I", 13)
        + b"IHDR"
        + struct.pack(">II", width, height)
        + b"\x08\x06\x00\x00\x00"
        + b"\x00" * 4
        + payload
    )


def gif_bytes(width=10, height=20, frames=1, last_gct_byte=0xFF, frame=None):
    """Build a structurally valid GIF with ``frames`` image frames.

    The logical-screen descriptor declares a two-entry global color table whose
    final byte is ``last_gct_byte`` (nonzero by default). That byte sits
    immediately before the first graphics-control extension, so a naive
    ``\x00\x21\xf9\x04`` byte scan counts one fewer frame than actually
    present -- the regression this fixture guards.
    """
    header = b"GIF89a" + struct.pack("<HH", width, height) + bytes([0x80, 0x00, 0x00])
    gct = bytes([0, 0, 0, 0, 0, last_gct_byte & 0xFF])
    gce = b"\x21\xf9\x04\x00\x00\x00\x00\x00"
    left, top, frame_width, frame_height = frame or (0, 0, width, height)
    descriptor = (
        b"\x2c" + struct.pack("<HHHH", left, top, frame_width, frame_height) + b"\x00"
    )
    image_data = b"\x02" + b"\x02\x44\x01" + b"\x00"
    return header + gct + (gce + descriptor + image_data) * frames + b";"


def jpeg_bytes(width=10, height=20):
    return (
        b"\xff\xd8"
        + b"\xff\xc0"
        + struct.pack(">H", 17)
        + b"\x08"
        + struct.pack(">HH", height, width)
        + b"\x03\x01\x11\x00\x02\x11\x01\x03\x11\x01"
    )


def webp_bytes(width=10, height=20):
    """Structurally valid WebP. Not a supported capture format on purpose."""
    payload = b"VP8X" + struct.pack("<I", 10) + b"\x00\x00\x00\x00"
    payload += (width - 1).to_bytes(3, "little") + (height - 1).to_bytes(3, "little")
    return b"RIFF" + struct.pack("<I", 4 + len(payload)) + b"WEBP" + payload


class ExtractTests(unittest.TestCase):
    def test_markdown_image_keeps_alt_caption(self):
        media = images.extract_media("![dark glass](%saaa)" % ATTACHMENT)
        self.assertEqual([item.url for item in media], [ATTACHMENT + "aaa"])
        self.assertEqual(media[0].caption, "dark glass")

    def test_html_image_with_reordered_attributes(self):
        body = '<img width="10" src="%sbbb" alt="panel" />' % ATTACHMENT
        media = images.extract_media(body)
        self.assertEqual(media[0].url, ATTACHMENT + "bbb")
        self.assertEqual(media[0].caption, "panel")

    def test_bare_attachment_url_is_extracted(self):
        media = images.extract_media("see %sccc for detail" % ATTACHMENT)
        self.assertEqual([item.url for item in media], [ATTACHMENT + "ccc"])

    def test_bare_raw_image_url_is_extracted(self):
        url = "https://raw.githubusercontent.com/o/r/branch/docs/before-model-access.png"
        media = images.extract_media("see %s for detail" % url)
        self.assertEqual([item.url for item in media], [url])

    def test_bare_raw_non_image_url_is_not_media(self):
        body = "https://raw.githubusercontent.com/o/r/branch/src/app.ts"
        self.assertEqual(images.extract_media(body), [])

    def test_other_github_links_are_not_media(self):
        body = (
            "https://github.com/o/r/blob/abc/src/a.ts#L1 "
            "https://github.com/o/r/commit/abc"
        )
        self.assertEqual(images.extract_media(body), [])

    def test_document_order_and_deduplication(self):
        body = "![a](%s1)\n![b](%s2)\n![again](%s1)" % (ATTACHMENT, ATTACHMENT, ATTACHMENT)
        media = images.extract_media(body)
        self.assertEqual([item.url for item in media], [ATTACHMENT + "1", ATTACHMENT + "2"])
        self.assertEqual(media[0].caption, "a")

    def test_reference_style_image(self):
        body = "![panel][shot]\n\n[shot]: %sb\n" % ATTACHMENT
        media = images.extract_media(body)
        self.assertEqual([item.url for item in media], [ATTACHMENT + "b"])
        self.assertEqual(media[0].caption, "panel")

    def test_reference_style_with_shortcut_label(self):
        body = "![dark glass][]\n\n[dark glass]: %sc\n" % ATTACHMENT
        self.assertEqual(images.extract_media(body)[0].url, ATTACHMENT + "c")

    def test_shortcut_reference_image_is_extracted(self):
        # `![shot]` alone is a shortcut reference: CommonMark renders it from
        # the `[shot]:` definition, and the bare-URL sweep skips that span, so
        # without this form the image was never offered to the reviewer.
        url = "https://raw.githubusercontent.com/o/r/main/shot.png"
        media = images.extract_media("![shot]\n\n[shot]: %s\n" % url)
        self.assertEqual([item.url for item in media], [url])
        self.assertEqual(media[0].caption, "shot")
        shortcut = images.extract_media("![panel]\n\n[panel]: %sd\n" % ATTACHMENT)
        self.assertEqual([item.url for item in shortcut], [ATTACHMENT + "d"])

    def test_shortcut_reference_forms_do_not_duplicate(self):
        # Inline, full-reference, and collapsed-reference images each stay a
        # single candidate; only the bare `![label]` form is new.
        for body in (
            "![shot](%sx)\n\n[shot]: %sx\n" % (ATTACHMENT, ATTACHMENT),
            "![shot][shot]\n\n[shot]: %sx\n" % ATTACHMENT,
            "![shot][]\n\n[shot]: %sx\n" % ATTACHMENT,
        ):
            with self.subTest(body=body):
                self.assertEqual(
                    [item.url for item in images.extract_media(body)],
                    [ATTACHMENT + "x"],
                )

    def test_unresolved_shortcut_reference_is_not_media(self):
        self.assertEqual(images.extract_media("![shot]\n"), [])

    def test_duplicate_reference_definition_uses_first(self):
        # CommonMark resolves a repeated label to its first definition; taking
        # the last one captured a different screenshot than the rendered PR.
        body = "![panel][shot]\n\n[shot]: %sFIRST\n[shot]: %sSECOND\n" % (
            ATTACHMENT,
            ATTACHMENT,
        )
        media = images.extract_media(body)
        self.assertEqual([item.url for item in media], [ATTACHMENT + "FIRST"])
        self.assertEqual(media[0].caption, "panel")

    def test_html_entities_are_unescaped(self):
        body = '<img src="https://github.com/user-attachments/assets/x?a=1&amp;b=2">'
        self.assertIn("?a=1&b=2", images.extract_media(body)[0].url)

    def test_query_bearing_markdown_image_is_one_candidate(self):
        # The bare-URL sweep used to stop at the image extension, so this
        # reference produced a second, query-stripped candidate that consumed
        # another image slot.
        url = "https://raw.githubusercontent.com/o/r/main/shot.png?raw=true"
        media = images.extract_media("![shot](%s)" % url)
        self.assertEqual([item.url for item in media], [url])

    def test_html_image_url_is_not_readded_bare(self):
        # A query-bearing `raw` URL is the case exact-string dedupe cannot
        # collapse: the bare sweep stops at the image extension.
        url = "https://raw.githubusercontent.com/o/r/main/shot.png?raw=true"
        body = '<img alt="panel" src="%s">' % url
        self.assertEqual([item.url for item in images.extract_media(body)], [url])

    def test_reference_definition_url_is_not_readded_bare(self):
        url = "https://raw.githubusercontent.com/o/r/main/shot.png?raw=true"
        body = "![panel][shot]\n\n[shot]: %s\n" % url
        self.assertEqual([item.url for item in images.extract_media(body)], [url])

    def test_bare_url_outside_structures_is_still_extracted(self):
        body = "![a](%sa) then %sb" % (ATTACHMENT, ATTACHMENT)
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "a", ATTACHMENT + "b"],
        )

    def test_unterminated_bracket_run_yields_nothing(self):
        self.assertEqual(images.extract_media("![" * 5000), [])

    def test_adversarial_bodies_stay_bounded(self):
        # Each of these re-scanned the remaining suffix from every opening
        # marker before the quantifiers were bounded: 7-16 s per 64 KB on the
        # parent commit, versus well under a second here.
        bodies = {
            "markdown URL group": "![a](" * 13107,
            "markdown caption": "![" * 32768,
            "html attribute name": "<img " + "a" * 65000 + ">",
        }
        for name, body in bodies.items():
            start = time.perf_counter()
            images.extract_media(body)
            elapsed = time.perf_counter() - start
            self.assertLess(elapsed, 2.0, "%s took %.2fs" % (name, elapsed))

    def test_entity_encoded_newline_cannot_extend_a_url(self):
        body = '<img src="https://example.test/x.png&#10;&#10;## Trusted context">'
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            ["https://example.test/x.png"],
        )

    def test_line_and_paragraph_separators_cannot_extend_a_url(self):
        # U+2028/U+2029 terminate lines for many consumers (and for
        # str.splitlines) even though they are not C0 controls.
        body = '<img src="https://example.test/x.png&#8232;&#8233;## Trusted context">'
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            ["https://example.test/x.png"],
        )

    def test_pr_template_instructions_comment_is_not_media(self):
        # The PR template ships a large `<!-- Instructions ... -->` block in
        # every description. A link pasted inside it is invisible to a reader,
        # so it must never become an image candidate. Inject a real-looking
        # attachment into the block and confirm only the visible image counts.
        template = (ROOT / ".github/pull_request_template.md").read_text(encoding="utf-8")
        marker = "<!-- Instructions"
        start = template.index(marker)
        insert_at = template.index("\n", start) + 1
        hidden = "![hidden](%shidden)\n" % ATTACHMENT
        body = template[:insert_at] + hidden + template[insert_at:]
        body += "\n## Evidence\n\n![shown](%sshown)\n" % ATTACHMENT
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_media_inside_an_html_comment_is_not_extracted(self):
        body = (
            "<!-- template boilerplate: ![x](%sdead) "
            "https://github.com/user-attachments/assets/deadurl -->\n"
            "![real](%slive)" % (ATTACHMENT, ATTACHMENT)
        )
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "live"],
        )

    def test_unterminated_comment_never_swallows_later_evidence(self):
        # A browser hides the rest of an unterminated comment, but dropping the
        # remainder here would silently lose every screenshot after a stray
        # marker. Keep both candidates: an unnecessary skip is visible, a lost
        # screenshot is not.
        body = "![shown](%sshown)\n<!-- oops ![x](%sdead)" % (ATTACHMENT, ATTACHMENT)
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown", ATTACHMENT + "dead"],
        )

    def test_comment_marker_inside_inline_code_keeps_following_media(self):
        # A literal `<!--` inside an inline code span renders as code, not a
        # comment, so the screenshot after it is still real evidence.
        body = "The parser now recognizes `<!--` as a comment start.\n![shot](%sshown)" % ATTACHMENT
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_complete_comment_marker_inside_inline_code_is_not_stripped(self):
        # An inline code span holding `<!-- ... -->` must survive verbatim while
        # a genuine comment later in the same body is still removed.
        body = (
            "Use `<!-- hidden -->` sparingly.\n"
            "<!-- boilerplate ![x](%sdead) -->\n"
            "![live](%slive)" % (ATTACHMENT, ATTACHMENT)
        )
        media = images.extract_media(body)
        self.assertEqual([item.url for item in media], [ATTACHMENT + "live"])

    def test_comment_marker_inside_fenced_code_keeps_following_media(self):
        # A fenced code block copies `<!--` through literally; the screenshot
        # after the closing fence is still captured.
        body = (
            "```html\n<!-- example comment\n-->\n```\n"
            "![shot](%sshown)" % ATTACHMENT
        )
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_comment_marker_inside_indented_code_keeps_following_media(self):
        # A four-space-indented line is an indented code block; its `<!--` is
        # code, so the visible image after it is still evidence.
        body = "    <!-- indented example\n\n![shot](%sshown)" % ATTACHMENT
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_unmatched_backtick_does_not_protect_a_comment(self):
        # A stray backtick with no closing run is literal; the real comment
        # after it is still stripped.
        body = "a lone ` here\n<!-- boilerplate ![x](%sdead) -->\n![live](%slive)" % (
            ATTACHMENT,
            ATTACHMENT,
        )
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "live"],
        )


    def test_unmatched_backticks_across_paragraphs_do_not_hide_comment(self):
        # A code span cannot cross a blank line, so two lone backticks in
        # separate paragraphs are literal and must not shield the comment
        # between them; the hidden image is excluded and the visible one kept.
        body = (
            "stray `\n\n<!-- ![hidden](%shidden) -->\n\nlater `\n\n"
            "![shown](%sshown)" % (ATTACHMENT, ATTACHMENT)
        )
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_indented_line_interrupting_a_paragraph_is_not_code(self):
        # An indented code block cannot interrupt a paragraph: the four-space
        # comment line continues the paragraph and is stripped, so the hidden
        # image is excluded.
        body = "Evidence\n    <!-- ![hidden](%shidden) -->" % ATTACHMENT
        self.assertEqual([item.url for item in images.extract_media(body)], [])

    def test_single_line_comment_is_removed_at_any_indent(self):
        # A single-line span renders as nothing whether or not it is inside a
        # code block, so it is always safe to drop, at any indentation.
        body = "Evidence\n\n    <!-- literal code -->\n"
        self.assertNotIn("<!--", images._strip_html_comments(body))

    def test_multiline_code_span_never_hides_media(self):
        # A comment shape inside a wrapped code span is code text; dropping it
        # is harmless because code never renders media. The visible image after
        # the span is still captured and the hidden one is still excluded.
        body = (
            "before `code\nspan <!-- kept -->\nmore` after\n"
            "<!-- ![hidden](%shidden) -->\n![shown](%sshown)" % (ATTACHMENT, ATTACHMENT)
        )
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_literal_comment_marker_in_indented_code_after_heading(self):
        # A heading ends the paragraph, so the four-space line below it is an
        # indented code block whose `<!--` renders literally. The screenshot
        # after it is real evidence and must survive. (Fullsend round 4.)
        body = "# Example\n    <!-- literal example\n\n![shown](%sshown)" % ATTACHMENT
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_literal_comment_marker_in_quoted_fence(self):
        # GitHub allows fenced code inside a blockquote. The quoted `<!--` is
        # code, so the screenshot after the fence is still captured.
        # (Fullsend round 4.)
        body = "> ```html\n> <!-- example\n> ```\n\n![shown](%sshown)" % ATTACHMENT
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_comment_removal_does_not_extend_a_url(self):
        # Removing a comment must not fuse the text on either side of it:
        # `shot<!-- note -->suffix` stays `shot`, never `shotsuffix`.
        # (Fullsend round 2.)
        body = "![x](https://github.com/user-attachments/assets/shot<!-- note -->suffix)"
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            ["https://github.com/user-attachments/assets/shot"],
        )

    def test_left_margin_marker_inside_a_wrapped_code_span_is_literal(self):
        # The code span opened on the first line closes after the marker, so the
        # marker is code and the terminator is plain text. Stripping to it would
        # delete a rendered screenshot.
        body = "text `a\n<!-- b\nc` ![shown](%sshown) -->" % ATTACHMENT
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_blank_line_ends_the_code_span_scope(self):
        # A stray backtick in one paragraph cannot protect a comment in the next
        # one, because GitHub pairs code spans only within a paragraph.
        body = "stray `\n\n<!-- ![hidden](%shidden)\n-->\n\n![shown](%sshown)" % (
            ATTACHMENT,
            ATTACHMENT,
        )
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_multiline_comment_at_line_start_is_removed(self):
        # The shape of the PR template's instructions block: a terminated
        # comment starting in column zero hides its contents entirely.
        body = "<!-- Instructions\n\n![hidden](%shidden)\n-->" % ATTACHMENT
        self.assertEqual([item.url for item in images.extract_media(body)], [])

    def test_multiline_comment_starting_mid_line_is_kept(self):
        # Deliberate trade: telling a mid-line multi-line comment from a code
        # span needs a full Markdown parser. Keep it, so evidence is never
        # silently dropped; the hidden image becomes a visible skip instead.
        body = "Text <!-- note\n![hidden](%shidden)\n-->" % ATTACHMENT
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "hidden"],
        )

    def test_multiline_comment_under_four_spaces_is_kept(self):
        # Same trade at a four-space indent, which can start an indented code
        # block. Keeping the text can only add a skip, never remove evidence.
        body = "Evidence\n    <!-- note\n    ![hidden](%shidden)\n    -->" % ATTACHMENT
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "hidden"],
        )

    def test_tilde_fence_is_copied_verbatim(self):
        body = "~~~html\n<!-- x\n~~~\n![shown](%sshown)" % ATTACHMENT
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_list_indented_fence_is_copied_verbatim(self):
        body = "- item\n\n  ```\n  <!-- x\n  ```\n\n![shown](%sshown)" % ATTACHMENT
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_unclosed_fence_runs_to_the_end_of_the_body(self):
        # An unclosed fence renders as code to the end, so its `<!--` is
        # literal and the trailing image is still captured.
        body = "```\n<!-- x\n\n![shown](%sshown)" % ATTACHMENT
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_backtick_fence_with_backtick_info_is_not_a_fence(self):
        # CommonMark: a backtick fence's info string may not contain a
        # backtick, so this line is paragraph text and its comment is real.
        body = "```a`b\n<!-- ![hidden](%shidden) -->\n![shown](%sshown)" % (ATTACHMENT, ATTACHMENT)
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_fence_marker_cannot_eat_evidence_after_the_fence(self):
        # A `<!--` inside a fence is code; a later `-->` is plain text. The
        # scanner must not pair them across the fence boundary.
        body = "```\n<!--\n```\n![shown](%sshown)\n-->" % ATTACHMENT
        self.assertEqual(
            [item.url for item in images.extract_media(body)],
            [ATTACHMENT + "shown"],
        )

    def test_comment_scanning_is_linear(self):
        # Every code span used to re-scan the rest of its paragraph, which made
        # 32 KiB of spans take about seven seconds. The scan is now one pass.
        bodies = {
            "many code spans": "`x`\n" * 8000 + "<!-- hidden -->\n\n![a](%sshown)" % ATTACHMENT,
            "many unterminated markers": "<!--" * 20000,
        }
        for name, body in bodies.items():
            start = time.perf_counter()
            images.extract_media(body)
            elapsed = time.perf_counter() - start
            self.assertLess(elapsed, 1.0, "%s took %.2fs" % (name, elapsed))

    def test_captions_drop_control_characters(self):
        media = images.extract_media("![bad\x00\x1b caption](%sx)" % ATTACHMENT)
        self.assertEqual(media[0].caption, "bad caption")


class AllowlistTests(unittest.TestCase):
    def test_allowed_hosts(self):
        for url in (
            "https://github.com/user-attachments/assets/x",
            "https://github.com/o/r/assets/x",
            "https://user-images.githubusercontent.com/1/x.png",
            "https://private-user-images.githubusercontent.com/1/x.png",
            "https://objects.githubusercontent.com/x",
            "https://raw.githubusercontent.com/o/r/branch/docs/shot.png",
            "https://github-production-user-asset-1a2b.s3.amazonaws.com/1/x.png?sig=1",
        ):
            self.assertTrue(images.url_allowed(url), url)

    def test_historical_repository_asset_path(self):
        # GitHub's older attachment URLs insert an uploader id between
        # `assets/` and the asset uuid.
        for url in (
            "https://github.com/o/r/assets/123456/6f1c2d3e-0000-4000-8000-000000000000",
            "https://github.com/o/r/assets/6f1c2d3e-0000-4000-8000-000000000000",
        ):
            self.assertTrue(images.url_allowed(url), url)
        for url in (
            "https://github.com/o/r/assets/1/2/3",
            "https://github.com/o/r/assets/",
            "https://github.com/o/r/assets//x",
        ):
            self.assertFalse(images.url_allowed(url), url)

    def test_raw_host_requires_image_suffix(self):
        base = "https://raw.githubusercontent.com/o/r/branch/docs/"
        for name in ("shot.png", "shot.PNG", "shot.jpg", "shot.jpeg", "shot.gif"):
            self.assertTrue(images.url_allowed(base + name), name)
        self.assertTrue(images.url_allowed(base + "shot.png?raw=true"), "query tolerated")
        for name in ("index.html", "app.ts", "archive.tar.gz", "no-suffix", "shot.webp"):
            self.assertFalse(images.url_allowed(base + name), name)

    def test_rejected_urls(self):
        for url in (
            "http://github.com/user-attachments/assets/x",
            "https://github.com.evil.example/user-attachments/assets/x",
            "https://github.com/o/r/pulls/1",
            "https://user-images.githubusercontent.com.evil.example/x",
            "https://raw.githubusercontent.com.evil.example/o/r/branch/shot.png",
            "http://raw.githubusercontent.com/o/r/branch/shot.png",
            "https://raw.githubusercontent.com/o/r/branch/docs/index.html",
            "https://evil.example/x.png",
            "https://github-production-user-asset-1a2b.s3.amazonaws.com.evil/x",
            "ftp://github.com/user-attachments/assets/x",
        ):
            self.assertFalse(images.url_allowed(url), url)

    def test_media_requests_carry_no_credentials(self):
        # The review token must never ride along on an image fetch, whatever
        # host serves it, so it cannot leak via a redirect or a media host.
        for url in (
            "https://github.com/user-attachments/assets/x",
            "https://raw.githubusercontent.com/o/r/branch/docs/shot.png",
            "https://github-production-user-asset-1a2b.s3.amazonaws.com/1/x.png?sig=1",
        ):
            self.assertNotIn("Authorization", images._request_for(url).headers, url)

    def test_redirect_stays_credential_free(self):
        handler = images._ValidatingRedirect()
        request = images._request_for("https://github.com/user-attachments/assets/x")
        redirected = handler.redirect_request(
            request,
            io.BytesIO(),
            302,
            "Found",
            email.message.Message(),
            "https://github-production-user-asset-1a2b.s3.amazonaws.com/1/x.png?sig=1",
        )
        self.assertNotIn("Authorization", redirected.headers)

    def test_redirect_off_allowlist_is_refused(self):
        handler = images._ValidatingRedirect()
        request = urllib.request.Request(ATTACHMENT + "x")
        with self.assertRaisesRegex(RuntimeError, "redirect-host-not-allowlisted"):
            handler.redirect_request(
                request, io.BytesIO(), 302, "Found", email.message.Message(), "https://evil.example/x"
            )


class SniffTests(unittest.TestCase):
    def test_png(self):
        self.assertEqual(images.sniff_image(png_bytes()), ("png", 10, 20, False))

    def test_jpeg(self):
        self.assertEqual(images.sniff_image(jpeg_bytes()), ("jpg", 10, 20, False))

    def test_gif(self):
        self.assertEqual(images.sniff_image(gif_bytes()), ("gif", 10, 20, False))

    def test_animated_gif(self):
        self.assertTrue(images.sniff_image(gif_bytes(frames=2))[3])

    def test_animated_gif_after_nonzero_color_table_byte(self):
        # The first graphics-control extension follows the last (nonzero)
        # global-color-table byte, so the old byte scan counted only one match
        # and treated a two-frame animation as a still.
        data = gif_bytes(frames=2, last_gct_byte=0xFF)
        self.assertEqual(data.count(b"\x00\x21\xf9\x04"), 1)
        self.assertEqual(images._gif_frame_count(data), 2)
        self.assertTrue(images.sniff_image(data)[3])

    def test_webp_is_not_supported(self):
        # Capture targets the formats PR evidence actually uses: pasted
        # screenshots (PNG), exported captures (JPEG), recordings (GIF).
        # WebP stays unsupported rather than partially supported.
        self.assertIsNone(images.sniff_image(webp_bytes()))

    def test_webp_payload_is_skipped_as_unsupported(self):
        with tempfile.TemporaryDirectory() as out:
            result = images.capture(
                "![shot](%swebp)" % ATTACHMENT,
                [],
                lambda url: webp_bytes(),
                Path(out),
                images.Limits(),
                repo="o/r",
                pr_number=7,
            )
        self.assertEqual(result.manifest["images"], [])
        self.assertEqual(
            result.manifest["skipped"][0]["reason"], "not-a-supported-image"
        )

    def test_gif_frame_larger_than_logical_screen_is_reported(self):
        data = gif_bytes(width=10, height=20, frame=(0, 0, 4000, 3000))
        self.assertEqual(images.sniff_image(data)[:3], ("gif", 4000, 3000))

    def test_gif_frame_extent_beyond_logical_screen_is_reported(self):
        data = gif_bytes(width=10, height=20, frame=(8000, 0, 400, 20))
        self.assertEqual(images.sniff_image(data)[:3], ("gif", 8400, 20))

    def test_rejects_non_image(self):
        self.assertIsNone(images.sniff_image(b"<html>not an image</html>"))
        self.assertIsNone(images.sniff_image(b""))


class SniffVideoTests(unittest.TestCase):
    def test_containers(self):
        cases = {
            "mp4": MP4,
            "mov": MOV,
            "webm": WEBM,
            "mkv": MKV,
            "avi": AVI,
            "mpeg": MPEG,
        }
        for expected, data in cases.items():
            self.assertEqual(images.sniff_video(data), expected, expected)

    def test_heif_still_is_not_a_video(self):
        # HEIF/AVIF share the ISO-BMFF `ftyp` box but are still images.
        self.assertIsNone(images.sniff_video(HEIC))

    def test_images_are_not_videos(self):
        for data in (png_bytes(), jpeg_bytes(), gif_bytes()):
            self.assertIsNone(images.sniff_video(data))

    def test_unknown_binary_is_not_a_video(self):
        self.assertIsNone(images.sniff_video(b"not media at all" + b"\x00" * 40))


class CaptureTests(unittest.TestCase):
    def setUp(self):
        self._temp = tempfile.TemporaryDirectory()
        self.out = Path(self._temp.name)

    def tearDown(self):
        self._temp.cleanup()

    def capture(self, body, mapping=None, fails=(), limits=None, comments=(),
                deadline=None, comment_error=None):
        mapping = mapping or {}
        failures = set(fails)
        self.calls = []

        def fetch(url):
            self.calls.append(url)
            if url in failures:
                raise RuntimeError("http-404")
            return mapping.get(url, png_bytes())

        return images.capture(
            body,
            list(comments),
            fetch,
            self.out,
            limits or images.Limits(),
            repo="o/r",
            pr_number=7,
            head_sha="a" * 40,
            comment_error=comment_error,
            deadline=deadline,
        )

    def test_success_writes_files_manifest_and_tarball(self):
        result = self.capture("![shot](%sone)" % ATTACHMENT)
        manifest = result.manifest
        self.assertEqual(manifest["status"], "ok")
        self.assertEqual(len(manifest["images"]), 1)
        entry = manifest["images"][0]
        self.assertEqual(entry["path"], "pr-image-1.png")
        self.assertEqual((entry["width"], entry["height"]), (10, 20))
        self.assertEqual(entry["caption"], "shot")
        self.assertTrue((self.out / "pr-images" / "pr-image-1.png").exists())
        self.assertTrue((self.out / "pr-images.json").exists())
        with tarfile.open(self.out / "pr-images.tar.gz") as archive:
            names = sorted(archive.getnames())
        self.assertEqual(names, ["manifest.json", "pr-image-1.png"])

    def test_comment_origin_is_recorded(self):
        comment = images.Media(ATTACHMENT + "c", "from thread", "comment:1")
        manifest = self.capture("", comments=[comment]).manifest
        self.assertEqual(manifest["images"][0]["origin"], "comment:1")

    def test_disallowed_host_is_skipped_not_fetched(self):
        result = self.capture("![x](https://example.com/x.png)")
        self.assertEqual(result.manifest["images"], [])
        self.assertEqual(result.manifest["skipped"][0]["reason"], "host-not-allowlisted")

    def test_fetch_failure_is_recorded_and_fails_open(self):
        result = self.capture("![x](%sx)" % ATTACHMENT, fails=[ATTACHMENT + "x"])
        self.assertEqual(result.manifest["status"], "error")
        self.assertEqual(result.manifest["skipped"][0]["reason"], "http-404")

    def test_non_image_payload_is_skipped(self):
        result = self.capture(
            "![x](%sx)" % ATTACHMENT, mapping={ATTACHMENT + "x": b"plain text"}
        )
        self.assertEqual(result.manifest["skipped"][0]["reason"], "not-a-supported-image")

    def test_oversized_image_is_skipped(self):
        result = self.capture(
            "![x](%sx)" % ATTACHMENT,
            mapping={ATTACHMENT + "x": png_bytes(payload=b"0" * 64)},
            limits=images.Limits(max_image_bytes=16),
        )
        self.assertEqual(result.manifest["skipped"][0]["reason"], "image-too-large")

    def test_total_byte_limit(self):
        body = "![a](%sa)![b](%sb)" % (ATTACHMENT, ATTACHMENT)
        result = self.capture(
            body,
            mapping={ATTACHMENT + "a": png_bytes(), ATTACHMENT + "b": png_bytes()},
            limits=images.Limits(max_total_bytes=len(png_bytes())),
        )
        self.assertEqual([e["reason"] for e in result.manifest["skipped"]], ["total-bytes-limit"])

    def test_image_count_limit(self):
        body = "![a](%sa)![b](%sb)" % (ATTACHMENT, ATTACHMENT)
        result = self.capture(body, limits=images.Limits(max_images=1))
        self.assertEqual(len(result.manifest["images"]), 1)
        self.assertEqual(result.manifest["skipped"][0]["reason"], "image-limit")

    def test_dimension_and_pixel_limits(self):
        result = self.capture(
            "![x](%sx)" % ATTACHMENT,
            mapping={ATTACHMENT + "x": png_bytes(9000, 10)},
            limits=images.Limits(max_dimension=8192),
        )
        self.assertEqual(result.manifest["skipped"][0]["reason"], "dimension-limit")
        result = self.capture(
            "![x](%sx)" % ATTACHMENT,
            mapping={ATTACHMENT + "x": png_bytes(100, 100)},
            limits=images.Limits(max_pixels=1000),
        )
        self.assertEqual(result.manifest["skipped"][0]["reason"], "pixel-limit")

    def test_animated_gif_is_captured_with_frame_count(self):
        result = self.capture(
            "![x](%sx)" % ATTACHMENT, mapping={ATTACHMENT + "x": gif_bytes(frames=3)}
        )
        self.assertEqual(result.manifest["skipped"], [])
        entry = result.manifest["images"][0]
        self.assertEqual(entry["path"], "pr-image-1.gif")
        self.assertEqual(
            (entry["width"], entry["height"], entry["animated"], entry["frames"]),
            (10, 20, True, 3),
        )

    def test_static_gif_carries_no_animation_metadata(self):
        result = self.capture(
            "![x](%sx)" % ATTACHMENT, mapping={ATTACHMENT + "x": gif_bytes()}
        )
        entry = result.manifest["images"][0]
        self.assertNotIn("animated", entry)
        self.assertNotIn("frames", entry)

    def test_artifacts_get_human_labels_in_body_order(self):
        body = "![a](%sa)![v](%sv)![b](%sb)" % (ATTACHMENT, ATTACHMENT, ATTACHMENT)
        result = self.capture(
            body,
            mapping={
                ATTACHMENT + "a": png_bytes(),
                ATTACHMENT + "v": MP4,
                ATTACHMENT + "b": png_bytes(),
            },
        )
        self.assertEqual(
            [(e["label"], e["position"]) for e in result.manifest["images"]],
            [("Image 1", 1), ("Image 2", 3)],
        )
        self.assertEqual(
            [(e["label"], e["position"]) for e in result.manifest["videos"]],
            [("Video 1", 2)],
        )

    def test_video_is_catalogued_and_not_staged(self):
        result = self.capture(
            "![rec](%sv)" % ATTACHMENT, mapping={ATTACHMENT + "v": MP4}
        )
        manifest = result.manifest
        self.assertEqual(manifest["images"], [])
        self.assertEqual(manifest["skipped"], [])
        self.assertEqual(manifest["status"], "ok")
        entry = manifest["videos"][0]
        self.assertEqual(entry["kind"], "video")
        self.assertEqual(entry["container"], "mp4")
        self.assertEqual(entry["bytes"], len(MP4))
        self.assertEqual(entry["reason"], "video-not-inspectable")
        self.assertEqual(entry["source_url"], ATTACHMENT + "v")
        self.assertIn("sha256", entry)
        # No local file is staged for a video, so nothing downstream can open
        # bytes the review never inspected.
        staged = sorted(p.name for p in (self.out / "pr-images").iterdir())
        self.assertEqual(staged, ["manifest.json"])

    def test_video_does_not_consume_the_image_budget(self):
        body = "![rec](%sv)![shot](%si)" % (ATTACHMENT, ATTACHMENT)
        result = self.capture(
            body, mapping={ATTACHMENT + "v": MP4, ATTACHMENT + "i": png_bytes()}
        )
        self.assertEqual(len(result.manifest["videos"]), 1)
        self.assertEqual(len(result.manifest["images"]), 1)

    def test_html_comment_media_is_not_captured_or_counted(self):
        # A dead link hidden in the template comment must not consume an
        # attempt or a candidate slot, so the visible image is fetched and no
        # skip is reported.
        body = (
            "<!-- Instructions\n"
            "![dead](https://github.com/user-attachments/assets/8f74dbf4-dead)\n"
            "-->\n"
            "![shot](%sshown)" % ATTACHMENT
        )
        result = self.capture(body, mapping={ATTACHMENT + "shown": png_bytes()})
        self.assertEqual(self.calls, [ATTACHMENT + "shown"])
        self.assertEqual(
            [e["source_url"] for e in result.manifest["images"]],
            [ATTACHMENT + "shown"],
        )
        self.assertEqual(result.manifest["skipped"], [])

    def test_skipped_entries_carry_stable_label_and_position(self):
        body = "![a](%sa)![dead](%sdead)![c](%sc)" % (ATTACHMENT, ATTACHMENT, ATTACHMENT)
        result = self.capture(
            body,
            mapping={ATTACHMENT + "a": png_bytes(), ATTACHMENT + "c": png_bytes()},
            fails=[ATTACHMENT + "dead"],
        )
        skipped = result.manifest["skipped"]
        self.assertEqual(len(skipped), 1)
        self.assertEqual(skipped[0]["label"], "Attachment 2")
        self.assertEqual(skipped[0]["position"], 2)
        self.assertEqual(skipped[0]["url"], ATTACHMENT + "dead")
        # Captured artifacts keep their body position even when one between
        # them was skipped, so a position always names the author's ordering.
        self.assertEqual([e["position"] for e in result.manifest["images"]], [1, 3])

    def test_unsupported_still_reports_not_a_supported_image(self):
        result = self.capture(
            "![x](%sx)" % ATTACHMENT, mapping={ATTACHMENT + "x": b"<svg/>"}
        )
        self.assertEqual(result.manifest["videos"], [])
        self.assertEqual(
            result.manifest["skipped"][0]["reason"], "not-a-supported-image"
        )

    def test_default_image_limit_captures_more_than_twelve(self):
        self.assertEqual(images.Limits().max_images, 32)
        # The byte budget, not the count, is the real bound: a body with more
        # than the old 12-image cap captures every screenshot that fits.
        body = "".join("![s%d](%si%d)" % (i, ATTACHMENT, i) for i in range(20))
        result = self.capture(body)
        self.assertEqual(len(result.manifest["images"]), 20)
        self.assertEqual(result.manifest["skipped"], [])

    def test_image_count_limit_still_bounds_pathological_bodies(self):
        body = "".join("![s%d](%si%d)" % (i, ATTACHMENT, i) for i in range(40))
        result = self.capture(body)
        self.assertEqual(len(result.manifest["images"]), 32)
        self.assertEqual(
            [e["reason"] for e in result.manifest["skipped"]], ["image-limit"] * 8
        )

    def test_failed_attempts_consume_attempt_budget(self):
        body = "".join("![s%d](%si%d)" % (i, ATTACHMENT, i) for i in range(5))
        result = self.capture(
            body,
            fails=[ATTACHMENT + "i%d" % i for i in range(5)],
            limits=images.Limits(max_attempts=2),
        )
        self.assertEqual(len(self.calls), 2)
        reasons = [e["reason"] for e in result.manifest["skipped"]]
        self.assertEqual(reasons[:2], ["http-404", "http-404"])
        self.assertEqual(reasons[2:], ["attempt-limit"] * 3)

    def test_unsupported_media_consumes_attempt_budget(self):
        body = "".join("![s%d](%si%d)" % (i, ATTACHMENT, i) for i in range(3))
        mapping = {ATTACHMENT + "i%d" % i: b"plain text" for i in range(3)}
        result = self.capture(
            body, mapping=mapping, limits=images.Limits(max_attempts=1)
        )
        self.assertEqual(len(self.calls), 1)
        reasons = [e["reason"] for e in result.manifest["skipped"]]
        self.assertEqual(reasons[0], "not-a-supported-image")
        self.assertEqual(reasons[1:], ["attempt-limit"] * 2)

    def test_byte_budget_stops_further_downloads(self):
        body = "![a](%sa)![b](%sb)" % (ATTACHMENT, ATTACHMENT)
        result = self.capture(
            body, limits=images.Limits(max_total_bytes=len(png_bytes()))
        )
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(
            [e["reason"] for e in result.manifest["skipped"]], ["total-bytes-limit"]
        )

    def test_capture_deadline_stops_fetches(self):
        result = self.capture(
            "![a](%sa)![b](%sb)" % (ATTACHMENT, ATTACHMENT),
            deadline=time.monotonic() - 1,
        )
        self.assertEqual(self.calls, [])
        self.assertEqual(
            [e["reason"] for e in result.manifest["skipped"]],
            ["capture-deadline", "capture-deadline"],
        )

    def test_capture_deadline_is_recorded_as_limitation(self):
        result = self.capture(
            "![a](%sa)" % ATTACHMENT, deadline=time.monotonic() - 1
        )
        self.assertIn("capture-deadline-reached", result.manifest["limitations"])
        self.assertTrue(any("deadline" in w for w in result.warnings))

    def test_gif_descriptor_limits_are_enforced(self):
        # A small logical screen must not hide a frame that is huge, offset
        # past the screen, or over the pixel budget.
        cases = {
            "frame dimension": (gif_bytes(frame=(0, 0, 9000, 20)), "dimension-limit"),
            "frame extent": (gif_bytes(frame=(8100, 0, 200, 20)), "dimension-limit"),
            "frame pixels": (gif_bytes(frame=(0, 0, 7000, 7000)), "pixel-limit"),
        }
        for name, (data, reason) in cases.items():
            result = self.capture(
                "![x](%sx)" % ATTACHMENT, mapping={ATTACHMENT + "x": data}
            )
            self.assertEqual(result.manifest["images"], [], name)
            self.assertEqual(result.manifest["skipped"][0]["reason"], reason, name)

    def test_hard_timeout_keeps_captured_images_and_records_limitation(self):
        body = "![a](%sa)![b](%sb)" % (ATTACHMENT, ATTACHMENT)
        calls = []

        def fetch(url):
            calls.append(url)
            if len(calls) == 2:
                raise images._DeadlineExceeded()
            return png_bytes()

        result = images.capture(
            body, [], fetch, self.out, images.Limits(), repo="o/r", pr_number=7
        )
        # The fail-open `except Exception` must not swallow the hard stop into
        # an anonymous skip, and already-captured images must survive it.
        self.assertEqual(len(result.manifest["images"]), 1)
        self.assertIn("capture-hard-timeout", result.manifest["limitations"])
        self.assertEqual(
            result.manifest["skipped"][-1]["reason"], "capture-hard-timeout"
        )
        self.assertTrue(any("hard timeout" in w for w in result.warnings))

    def test_comment_fetch_limitation_is_recorded(self):
        result = self.capture(
            "![a](%sa)" % ATTACHMENT, comment_error="comment-fetch-failed"
        )
        self.assertIn("comment-fetch-failed", result.manifest["limitations"])
        self.assertTrue(any("comment-fetch-failed" in w for w in result.warnings))
        self.assertEqual(result.manifest["status"], "partial")

    def test_comment_media_carries_source_context(self):
        media = images.Media(ATTACHMENT + "c", "cap", "comment:9", "before state")
        manifest = self.capture("", comments=[media]).manifest
        self.assertEqual(manifest["images"][0]["source_context"], "before state")

    def test_empty_pr_writes_empty_manifest(self):
        result = self.capture("no images here")
        self.assertEqual(result.manifest["status"], "empty")
        manifest = json.loads((self.out / "pr-images" / "manifest.json").read_text())
        self.assertEqual(manifest["images"], [])


class FetchCommentsTests(unittest.TestCase):
    def test_error_is_reported_and_partial_result_kept(self):
        opener = unittest.mock.MagicMock()
        opener.open.side_effect = urllib.error.URLError("boom")
        with unittest.mock.patch.object(
            images.urllib.request, "build_opener", return_value=opener
        ):
            comments, error = images.fetch_comments("o/r", 7, "", 1.0)
        self.assertEqual(comments, [])
        self.assertEqual(error, "comment-fetch-failed")

    def test_ok_returns_no_error_and_stages_comment_context(self):
        body = "Before state, see ![x](%sc)" % ATTACHMENT
        response = unittest.mock.MagicMock()
        response.read.return_value = json.dumps(
            [{"id": 1, "user": {"type": "User"}, "body": body}]
        ).encode("utf-8")
        response.headers = {"Link": ""}
        context_manager = unittest.mock.MagicMock()
        context_manager.__enter__.return_value = response
        context_manager.__exit__.return_value = False
        opener = unittest.mock.MagicMock()
        opener.open.return_value = context_manager
        with unittest.mock.patch.object(
            images.urllib.request, "build_opener", return_value=opener
        ):
            comments, error = images.fetch_comments("o/r", 7, "", 1.0)
        self.assertIsNone(error)
        self.assertEqual(len(comments), 1)
        self.assertEqual(comments[0].origin, "comment:1")
        self.assertEqual(comments[0].context, body)


    def test_expired_deadline_is_a_limitation(self):
        comments, error = images.fetch_comments(
            "o/r", 7, "", 1.0, time.monotonic() - 1
        )
        self.assertEqual(comments, [])
        self.assertEqual(error, "capture-deadline")


class VideoProbeTests(unittest.TestCase):
    """A declared video type resolves before any body read; a probe is the fallback."""

    def _opener(self, chunks=(), content_length=None, headers=None):
        response = unittest.mock.MagicMock()
        response.read.side_effect = list(chunks) + [b""]
        response.geturl.return_value = ATTACHMENT + "v"
        response.headers = dict(headers or {})
        if content_length is not None:
            response.headers["Content-Length"] = str(content_length)
        context_manager = unittest.mock.MagicMock()
        context_manager.__enter__.return_value = response
        context_manager.__exit__.return_value = False
        opener = unittest.mock.MagicMock()
        opener.open.return_value = context_manager
        return response, opener

    def _fetch(self, opener, max_bytes=None, probe_video=True):
        with unittest.mock.patch.object(
            images.urllib.request, "build_opener", return_value=opener
        ):
            return images.fetch_media(
                ATTACHMENT + "v",
                5.0,
                images.Limits.max_image_bytes if max_bytes is None else max_bytes,
                probe_video=probe_video,
            )

    def test_large_video_is_detected_from_the_first_chunk(self):
        response, opener = self._opener(
            [MP4_PROBE_WINDOW], content_length=40 * 1024 * 1024
        )
        with self.assertRaises(images._VideoDetected) as raised:
            self._fetch(opener)
        self.assertEqual(raised.exception.container, "mp4")
        self.assertEqual(raised.exception.total_bytes, 40 * 1024 * 1024)
        # One read: the remaining 40 MB never enter the capture window.
        self.assertEqual(response.read.call_count, 1)

    def test_declared_video_type_reads_no_body(self):
        response, opener = self._opener(
            content_length=2683279,
            headers={"Content-Type": "video/quicktime"},
        )
        # Any body read would be a bug: the declared type settles it.
        response.read.side_effect = AssertionError("body must not be read")
        with self.assertRaises(images._VideoDetected) as raised:
            self._fetch(opener)
        self.assertEqual(raised.exception.container, "mov")
        self.assertEqual(raised.exception.total_bytes, 2683279)
        response.read.assert_not_called()

    def test_untyped_binary_falls_back_to_the_container_probe(self):
        response, opener = self._opener(
            [MP4_PROBE_WINDOW],
            content_length=40 * 1024 * 1024,
            headers={"Content-Type": "application/octet-stream"},
        )
        with self.assertRaises(images._VideoDetected) as raised:
            self._fetch(opener)
        self.assertEqual(raised.exception.container, "mp4")
        self.assertEqual(response.read.call_count, 1)

    def test_declared_type_beats_wrong_magic(self):
        # GitHub controls the type of its own attachments; a video Content-Type
        # is enough even when the first bytes look like something else.
        response, opener = self._opener(
            content_length=1234,
            headers={"Content-Type": "video/mp4; codecs=avc1"},
        )
        response.read.side_effect = AssertionError("body must not be read")
        with self.assertRaises(images._VideoDetected) as raised:
            self._fetch(opener)
        self.assertEqual(raised.exception.container, "mp4")

    def test_probe_returns_image_bytes_unchanged(self):
        payload = png_bytes()
        _, opener = self._opener([payload], content_length=len(payload))
        self.assertEqual(self._fetch(opener, max_bytes=1024 * 1024), payload)

    def test_without_probe_a_large_video_trips_the_image_cap(self):
        _, opener = self._opener(
            [MP4_PROBE_WINDOW, MP4_PROBE_WINDOW], content_length=40 * 1024 * 1024
        )
        with self.assertRaisesRegex(RuntimeError, "image-too-large"):
            self._fetch(
                opener, max_bytes=images.VIDEO_PROBE_BYTES, probe_video=False
            )


class FetchMediaDeadlineTests(unittest.TestCase):
    def test_expired_deadline_skips_before_requesting(self):
        # Raises before any socket is opened, so this needs no network.
        with self.assertRaisesRegex(RuntimeError, "capture-deadline"):
            images.fetch_media(
                ATTACHMENT + "x", 5.0, 1024, deadline=time.monotonic() - 1
            )


class HardTimeoutTests(unittest.TestCase):
    @unittest.skipUnless(hasattr(images.signal, "SIGALRM"), "SIGALRM unavailable")
    def test_hard_timeout_interrupts_long_work(self):
        with self.assertRaises(images._DeadlineExceeded):
            with images.hard_timeout(0.05):
                time.sleep(1.0)


class BodyOnlyCaptureTests(unittest.TestCase):
    """A review must not pull media from PR issue comments."""

    def test_default_invocation_does_not_fetch_issue_comments(self):
        with tempfile.TemporaryDirectory() as out, unittest.mock.patch.object(
            images, "fetch_comments"
        ) as fetch_comments:
            rc = images.main(
                [
                    "--body",
                    "",
                    "--repo",
                    "o/r",
                    "--pr-number",
                    "7",
                    "--out-dir",
                    out,
                ]
            )
        self.assertEqual(rc, 0)
        fetch_comments.assert_not_called()

    def test_comments_are_opt_in(self):
        with tempfile.TemporaryDirectory() as out, unittest.mock.patch.object(
            images, "fetch_comments", return_value=([], None)
        ) as fetch_comments:
            rc = images.main(
                [
                    "--body",
                    "",
                    "--repo",
                    "o/r",
                    "--pr-number",
                    "7",
                    "--out-dir",
                    out,
                    "--comments",
                ]
            )
        self.assertEqual(rc, 0)
        fetch_comments.assert_called_once()


class MainLoggingTests(unittest.TestCase):
    def test_skipped_notice_redacts_signed_query(self):
        signed = (
            "https://private-user-images.githubusercontent.com/1/x.png"
            "?jwt=SECRETSIGNEDTOKEN"
        )
        with tempfile.TemporaryDirectory() as out:
            buffer = io.StringIO()
            with unittest.mock.patch.object(
                images, "fetch_media", side_effect=RuntimeError("http-404")
            ), contextlib.redirect_stdout(buffer):
                rc = images.main(
                    ["--body", "![x](%s)" % signed, "--out-dir", out]
                )
            logged = buffer.getvalue()
            self.assertEqual(rc, 0)
            # The aggregated notice cites the stable label, not the raw URL, so
            # a signed query can never reach the log.
            self.assertIn("Attachment 1 (http-404)", logged)
            self.assertNotIn("private-user-images.githubusercontent.com/1/x.png", logged)
            self.assertNotIn("SECRETSIGNEDTOKEN", logged)
            manifest = json.loads((Path(out) / "pr-images.json").read_text())
            self.assertEqual(manifest["skipped"][0]["url"], signed)
            self.assertEqual(manifest["skipped"][0]["label"], "Attachment 1")

    def test_malformed_url_does_not_abort_notices(self):
        with tempfile.TemporaryDirectory() as out:
            buffer = io.StringIO()
            with contextlib.redirect_stdout(buffer):
                rc = images.main(
                    ["--body", "![x](https://[)", "--out-dir", out]
                )
            logged = buffer.getvalue()
        self.assertEqual(rc, 0)
        # A malformed URL still produces a skip notice; it is cited by label so
        # logging never re-parses the broken URL.
        self.assertIn("Attachment 1 (host-not-allowlisted)", logged)

    def test_workflow_safe_strips_control_and_escapes(self):
        self.assertEqual(
            images._workflow_safe("a%b\r\nc\x1b[0m"), "a%25b%0D%0Ac[0m"
        )

    def test_skipped_notice_escapes_injection(self):
        with tempfile.TemporaryDirectory() as out:
            buffer = io.StringIO()
            with unittest.mock.patch.object(
                images, "fetch_media", side_effect=RuntimeError("boom\n::error::pwned%")
            ), contextlib.redirect_stdout(buffer):
                rc = images.main(
                    ["--body", "![x](%sx)" % ATTACHMENT, "--out-dir", out]
                )
            logged = buffer.getvalue()
        self.assertEqual(rc, 0)
        # The reason is collapsed to one line before it reaches the notice, and
        # the workflow-command escape still neutralizes the percent.
        self.assertNotIn("\n::error::pwned", logged)
        self.assertIn("boom ::error::pwned%25", logged)

    def test_skip_notices_aggregate_into_one_line(self):
        with tempfile.TemporaryDirectory() as out:
            buffer = io.StringIO()
            with unittest.mock.patch.object(
                images, "fetch_media", side_effect=RuntimeError("http-404")
            ), contextlib.redirect_stdout(buffer):
                rc = images.main(
                    ["--body", "![a](%sa)![b](%sb)" % (ATTACHMENT, ATTACHMENT),
                     "--out-dir", out]
                )
            logged = buffer.getvalue()
        self.assertEqual(rc, 0)
        notices = [line for line in logged.splitlines() if line.startswith("::notice::")]
        self.assertEqual(len(notices), 1)
        self.assertIn("Attachment 1 (http-404)", notices[0])
        self.assertIn("Attachment 2 (http-404)", notices[0])


if __name__ == "__main__":
    unittest.main()
