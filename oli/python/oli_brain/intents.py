"""Hybrid intent classification: slash commands, weighted rules, then a small
TF-IDF + softmax-regression model trained from a seed corpus at import time.

The model is trained locally on a few hundred hand-written utterances. It is a
real classifier (bag of n-grams, learned weights, softmax probabilities) but it
is not a language model: it recognises phrasing it was shown, and the rule tier
carries the unambiguous cases.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass

from .tokenize import content_tokens, tokenize


class Intent:
    READ_FILE = "read_file"
    SEARCH_CODE = "search_code"
    EXPLAIN_SYMBOL = "explain_symbol"
    RUN_TESTS = "run_tests"
    GIT_STATUS = "git_status"
    GIT_DIFF = "git_diff"
    GIT_COMMIT = "git_commit"
    PATCH_EDIT = "patch_edit"
    INDEX_REPO = "index_repo"
    MEMORY = "memory"
    STATUS = "status"
    HELP = "help"
    GREET = "greet"
    SMALLTALK = "smalltalk"
    CANCEL = "cancel"
    CONFIRM = "confirm"
    UNKNOWN = "unknown"


ALL_INTENTS = [
    Intent.READ_FILE,
    Intent.SEARCH_CODE,
    Intent.EXPLAIN_SYMBOL,
    Intent.RUN_TESTS,
    Intent.GIT_STATUS,
    Intent.GIT_DIFF,
    Intent.GIT_COMMIT,
    Intent.PATCH_EDIT,
    Intent.INDEX_REPO,
    Intent.MEMORY,
    Intent.STATUS,
    Intent.HELP,
    Intent.GREET,
    Intent.SMALLTALK,
    Intent.CANCEL,
    Intent.CONFIRM,
]

SLASH_COMMANDS = {
    "/help": Intent.HELP,
    "/status": Intent.STATUS,
    "/diff": Intent.GIT_DIFF,
    "/index": Intent.INDEX_REPO,
    "/skills": Intent.STATUS,
    "/memory": Intent.MEMORY,
    "/clear": Intent.CANCEL,
}

# Tier 2: unambiguous phrasing. First match wins, ordered most specific first.
RULES: list[tuple[Intent, re.Pattern[str]]] = [
    (Intent.CANCEL, re.compile(r"\b(?:stop|cancel|abort|never ?mind)\b")),
    (Intent.CONFIRM, re.compile(r"^(?:yes|y|ok|okay|sure|do it|go ahead|apply)\b")),
    (Intent.GIT_DIFF, re.compile(
        r"\b(?:diff|what changed|uncommitted|since (?:the )?(?:last )?commit)\b"
    )),
    (Intent.GIT_COMMIT, re.compile(r"\b(?:make|create|do|perform)?\s*(?:a )?commit\b")),
    (Intent.GIT_STATUS, re.compile(r"\b(?:git status|status of the repo|working tree)\b")),
    (Intent.RUN_TESTS, re.compile(r"\b(?:run|rerun)\b.*\b(?:tests?|specs?|suite)\b|\btests?\b.*\bfail")),
    (Intent.INDEX_REPO, re.compile(r"\b(?:re-?index|rebuild (?:the )?index|index (?:the )?(?:repo|codebase))\b")),
    (Intent.MEMORY, re.compile(r"\b(?:what do you remember|session memory|memory of this session)\b")),
    (Intent.HELP, re.compile(r"\b(?:what can you do|which commands|list commands|^help$)\b")),
    (Intent.PATCH_EDIT, re.compile(r"\b(?:fix|patch|edit|change|rename|refactor|replace|update)\b")),
    (Intent.READ_FILE, re.compile(r"\b(?:read|open|show me)\b.*\b(?:file|contents?)\b|\bcontents? of\b")),
    (Intent.EXPLAIN_SYMBOL, re.compile(r"\b(?:explain|what does|how does|describe)\b")),
    (Intent.SEARCH_CODE, re.compile(r"\b(?:find|search|locate|grep|where is|where does|which file|look for)\b")),
    (Intent.STATUS, re.compile(r"^(?:status|how are things|what's the state)\b")),
    (Intent.GREET, re.compile(r"^(?:hi|hey|hello|yo|good (?:morning|evening))\b")),
    (Intent.SMALLTALK, re.compile(r"\b(?:thanks|thank you|nice|cool|great)\b")),
]

SEED_CORPUS: list[tuple[str, Intent]] = [
    # read_file
    ("show me the contents of the sidebar component", Intent.READ_FILE),
    ("read src/routes.ts", Intent.READ_FILE),
    ("open the config file and tell me what is inside", Intent.READ_FILE),
    ("cat the package json", Intent.READ_FILE),
    ("what is in the caddyfile", Intent.READ_FILE),
    ("print lines 20 to 40 of the router", Intent.READ_FILE),
    # search_code
    ("where is the oli route registered", Intent.SEARCH_CODE),
    ("find every place that uses default working dir", Intent.SEARCH_CODE),
    ("search the repo for sidebar oli link", Intent.SEARCH_CODE),
    ("which file defines the splash screen", Intent.SEARCH_CODE),
    ("locate the theme tokens", Intent.SEARCH_CODE),
    ("grep for showModal everywhere", Intent.SEARCH_CODE),
    ("find usages of useEnsureOliAgent", Intent.SEARCH_CODE),
    ("where do we handle file uploads", Intent.SEARCH_CODE),
    ("search for the string sidebar-oli-link", Intent.SEARCH_CODE),
    # explain_symbol
    ("explain what deriveOliStatus does", Intent.EXPLAIN_SYMBOL),
    ("how does the permission gate work", Intent.EXPLAIN_SYMBOL),
    ("what does buildWorkingDir do", Intent.EXPLAIN_SYMBOL),
    ("describe the oli session hook", Intent.EXPLAIN_SYMBOL),
    ("why does the conversation list not sort", Intent.EXPLAIN_SYMBOL),
    ("explain this function to me", Intent.EXPLAIN_SYMBOL),
    # run_tests
    ("run the test suite", Intent.RUN_TESTS),
    ("run tests for the sidebar", Intent.RUN_TESTS),
    ("do the unit tests pass", Intent.RUN_TESTS),
    ("pytest the brain module", Intent.RUN_TESTS),
    ("cargo test the core crate", Intent.RUN_TESTS),
    ("the tests are failing, run them again", Intent.RUN_TESTS),
    # git_status
    ("git status", Intent.GIT_STATUS),
    ("what is the status of the working tree", Intent.GIT_STATUS),
    ("are there uncommitted files", Intent.GIT_STATUS),
    ("which branch am i on", Intent.GIT_STATUS),
    ("show staged and unstaged changes", Intent.GIT_STATUS),
    # git_diff
    ("show me the diff", Intent.GIT_DIFF),
    ("what changed since the last commit", Intent.GIT_DIFF),
    ("diff the working tree against head", Intent.GIT_DIFF),
    ("give me the patch for the staged files", Intent.GIT_DIFF),
    # git_commit
    ("commit these changes", Intent.GIT_COMMIT),
    ("commit with the message fix sidebar routing", Intent.GIT_COMMIT),
    ("make a commit of the staged work", Intent.GIT_COMMIT),
    ("create a commit for the flutter port", Intent.GIT_COMMIT),
    # patch_edit
    ("fix the sidebar link so it opens oli", Intent.PATCH_EDIT),
    ("rename the component to OliTranscript", Intent.PATCH_EDIT),
    ("replace settings agents with oli in the rail", Intent.PATCH_EDIT),
    ("refactor the transcript into smaller pieces", Intent.PATCH_EDIT),
    ("change the default endpoint to port 4173", Intent.PATCH_EDIT),
    ("update the test to assert the new href", Intent.PATCH_EDIT),
    ("patch the caddyfile security header", Intent.PATCH_EDIT),
    ("make the boxes have outlines", Intent.PATCH_EDIT),
    # index_repo
    ("reindex the codebase", Intent.INDEX_REPO),
    ("rebuild the local index", Intent.INDEX_REPO),
    ("index this repo so search is fast", Intent.INDEX_REPO),
    ("refresh the search index", Intent.INDEX_REPO),
    # memory
    ("what do you remember about this session", Intent.MEMORY),
    ("show the session memory", Intent.MEMORY),
    ("what files did we touch earlier", Intent.MEMORY),
    # status
    ("status", Intent.STATUS),
    ("how are things looking", Intent.STATUS),
    ("what is the state of the session", Intent.STATUS),
    ("are you connected to the daemon", Intent.STATUS),
    # help
    ("what can you do", Intent.HELP),
    ("list the commands", Intent.HELP),
    ("help me understand the commands", Intent.HELP),
    ("show the slash commands", Intent.HELP),
    # greet / smalltalk
    ("hi oli", Intent.GREET),
    ("hello there", Intent.GREET),
    ("good morning", Intent.GREET),
    ("thanks, that helped", Intent.SMALLTALK),
    ("nice work", Intent.SMALLTALK),
    # cancel / confirm
    ("stop", Intent.CANCEL),
    ("cancel that", Intent.CANCEL),
    ("never mind", Intent.CANCEL),
    ("yes do it", Intent.CONFIRM),
    ("go ahead and apply", Intent.CONFIRM),
    ("okay", Intent.CONFIRM),
]


def _features(text: str) -> list[str]:
    tokens = content_tokens(text)
    features = list(tokens)
    features.extend(f"{a}_{b}" for a, b in zip(tokens, tokens[1:]))
    features.extend(f"c3:{token[:3]}" for token in tokens if len(token) > 3)
    return features


class TfidfVectorizer:
    """Sublinear TF-IDF with L2 normalisation, fitted on the seed corpus."""

    def __init__(self) -> None:
        self.vocabulary: dict[str, int] = {}
        self.idf: list[float] = []

    def fit(self, documents: list[list[str]]) -> "TfidfVectorizer":
        document_frequency: dict[str, int] = {}
        for features in documents:
            for feature in set(features):
                document_frequency[feature] = document_frequency.get(feature, 0) + 1
        self.vocabulary = {
            feature: index
            for index, feature in enumerate(sorted(document_frequency))
        }
        total = len(documents)
        self.idf = [0.0] * len(self.vocabulary)
        for feature, index in self.vocabulary.items():
            df = document_frequency[feature]
            self.idf[index] = math.log((1 + total) / (1 + df)) + 1.0
        return self

    def transform(self, features: list[str]) -> list[float]:
        counts: dict[int, float] = {}
        for feature in features:
            index = self.vocabulary.get(feature)
            if index is None:
                continue
            counts[index] = counts.get(index, 0.0) + 1.0
        vector = [0.0] * len(self.vocabulary)
        for index, count in counts.items():
            vector[index] = (1.0 + math.log(count)) * self.idf[index]
        norm = math.sqrt(sum(value * value for value in vector))
        if norm == 0.0:
            return vector
        return [value / norm for value in vector]


class SoftmaxRegression:
    """Multinomial logistic regression trained with batch gradient descent."""

    def __init__(self, learning_rate: float = 0.6, epochs: int = 260) -> None:
        self.learning_rate = learning_rate
        self.epochs = epochs
        self.labels: list[str] = []
        self.weights: list[list[float]] = []
        self.bias: list[float] = []

    def fit(self, vectors: list[list[float]], labels: list[str]) -> "SoftmaxRegression":
        self.labels = sorted(set(labels))
        label_index = {label: index for index, label in enumerate(self.labels)}
        dimensions = len(vectors[0])
        self.weights = [[0.0] * dimensions for _ in self.labels]
        self.bias = [0.0] * len(self.labels)
        targets = [label_index[label] for label in labels]

        # Vectors are sparse (a handful of n-grams per utterance), so both the
        # forward and the gradient pass walk non-zero dimensions only.
        sparse = [
            [(index, value) for index, value in enumerate(vector) if value]
            for vector in vectors
        ]
        for _ in range(self.epochs):
            grad_w = [[0.0] * dimensions for _ in self.labels]
            grad_b = [0.0] * len(self.labels)
            for entries, target in zip(sparse, targets):
                scores = [
                    self.bias[class_index]
                    + sum(
                        self.weights[class_index][index] * value
                        for index, value in entries
                    )
                    for class_index in range(len(self.labels))
                ]
                peak = max(scores)
                exponentials = [math.exp(score - peak) for score in scores]
                total = sum(exponentials)
                for class_index, exponential in enumerate(exponentials):
                    error = exponential / total - (
                        1.0 if class_index == target else 0.0
                    )
                    if error == 0.0:
                        continue
                    grad_b[class_index] += error
                    row = grad_w[class_index]
                    for index, value in entries:
                        row[index] += error * value
            scale = 1.0 / max(1, len(vectors))
            for class_index in range(len(self.labels)):
                self.bias[class_index] -= (
                    self.learning_rate * grad_b[class_index] * scale
                )
                row = self.weights[class_index]
                grad_row = grad_w[class_index]
                for index in range(dimensions):
                    if grad_row[index]:
                        row[index] -= self.learning_rate * grad_row[index] * scale
        return self

    def _softmax(self, vector: list[float]) -> list[float]:
        entries = [(index, value) for index, value in enumerate(vector) if value]
        scores = [
            self.bias[class_index]
            + sum(self.weights[class_index][index] * value for index, value in entries)
            for class_index in range(len(self.labels))
        ]
        peak = max(scores)
        exponentials = [math.exp(score - peak) for score in scores]
        total = sum(exponentials)
        return [value / total for value in exponentials]

    def predict_proba(self, vector: list[float]) -> list[tuple[str, float]]:
        probabilities = self._softmax(vector)
        ranked = sorted(
            zip(self.labels, probabilities), key=lambda item: item[1], reverse=True
        )
        return [(label, probability) for label, probability in ranked]


@dataclass(frozen=True)
class Classification:
    intent: Intent
    confidence: float
    tier: str
    candidates: tuple[tuple[str, float], ...] = ()


class IntentClassifier:
    """Tier 1 slash, tier 2 rules, tier 3 trained model."""

    def __init__(self) -> None:
        self._vectorizer = TfidfVectorizer()
        features = [_features(text) for text, _ in SEED_CORPUS]
        self._vectorizer.fit(features)
        vectors = [self._vectorizer.transform(item) for item in features]
        self._model = SoftmaxRegression()
        self._model.fit(vectors, [intent for _, intent in SEED_CORPUS])

    def classify(self, text: str) -> Classification:
        stripped = text.strip()
        if not stripped:
            return Classification(Intent.UNKNOWN, 0.0, "empty")

        if stripped.startswith("/"):
            command = stripped.split()[0].lower()
            if command in SLASH_COMMANDS:
                return Classification(SLASH_COMMANDS[command], 1.0, "slash")

        lowered = stripped.lower()
        for intent, pattern in RULES:
            if pattern.search(lowered):
                return Classification(intent, 0.9, "rule")

        vector = self._vectorizer.transform(_features(stripped))
        ranked = self._model.predict_proba(vector)
        if not ranked:
            return Classification(Intent.UNKNOWN, 0.0, "model")
        best_label, best_score = ranked[0]
        return Classification(
            best_label,
            round(best_score, 4),
            "model",
            tuple((label, round(score, 4)) for label, score in ranked[:3]),
        )

    def keywords(self, text: str) -> list[str]:
        """Tokens the retrieval step should score, longest first."""
        return sorted(set(tokenize(text)), key=len, reverse=True)
