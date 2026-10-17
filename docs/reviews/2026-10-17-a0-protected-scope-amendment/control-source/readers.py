"""Exact outcome reader. No control is dispatched at import."""
import json


def exact_named(error, expected):
    return type(error) is AssertionError and str(error) == expected


def reader_cases():
    label = 'scope-reader-exact-sentinel'
    return [
        ('reader-exact', AssertionError(label), True),
        ('reader-harmless', None, False),
        ('reader-wrong-reason', AssertionError('wrong-reason'), False),
        ('reader-suffix', AssertionError(label + ':suffix'), False),
        ('reader-value-error', ValueError(label), False),
        ('reader-json-error', json.JSONDecodeError('inert reader only', '{', 0), False),
    ]
