#!/usr/bin/env python3
"""Writes the unsigned iOS shortcut that reports the battery level.

    deploy/shortcut.py OUTPUT.shortcut

iPhone and iPad only open signed shortcuts, so the file has to be signed before
it can be shared. It holds no address: the iPhone asks for it while installing.
"""

import plistlib
import sys
import uuid

PLACEHOLDER = "\ufffc"
ACTION = "is.workflow.actions."

actions = []


def add(identifier, **parameters):
    actions.append(
        {
            "WFWorkflowActionIdentifier": ACTION + identifier,
            "WFWorkflowActionParameters": parameters,
        }
    )


def output(name):
    """Return the parameters and the reference for the result of an action."""
    key = str(uuid.uuid4()).upper()
    return (
        {"UUID": key, "CustomOutputName": name},
        {"Type": "ActionOutput", "OutputUUID": key, "OutputName": name},
    )


def attachment(reference):
    return {"Value": reference, "WFSerializationType": "WFTextTokenAttachment"}


def text(*parts):
    """Join strings and references into one text with variables."""
    string, ranges = "", {}
    for part in parts:
        if isinstance(part, dict):
            ranges["{%d, 1}" % len(string)] = part
            part = PLACEHOLDER
        string += part
    return {
        "Value": {"string": string, "attachmentsByRange": ranges},
        "WFSerializationType": "WFTextTokenString",
    }


def condition(group, mode, **parameters):
    add("conditional", GroupingIdentifier=group, WFControlFlowMode=mode, **parameters)


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)

    add(
        "comment",
        WFCommentActionText="Sends the battery level of the baby's phone to your "
        "baby-monitor server. Run it from personal automations.\n"
        "https://github.com/tuxal2/baby-monitor#battery-of-the-babys-phone",
    )

    question = len(actions)
    result, page = output("Page")
    add("gettext", WFTextActionText="", **result)

    # https://server/s/NAME?options -> https://server/api/battery/NAME
    result, address = output("Address")
    add(
        "text.replace",
        WFInput=text(page),
        WFReplaceTextFind=r"^\s*(https?://.+?)/s/([^/?#\s]+)[\s\S]*$",
        WFReplaceTextReplace="$1/api/battery/$2",
        WFReplaceTextRegularExpression=True,
        WFReplaceTextCaseSensitive=True,
        **result,
    )

    result, level = output("Level")
    add("getbatterylevel", Subject="Battery Level", **result)
    result, plugged = output("Plugged In")
    add("getbatterylevel", Subject="Is Connected to Charger", **result)

    # As a text it would be "Yes" in the language of the phone
    group = str(uuid.uuid4()).upper()
    condition(
        group,
        0,
        WFInput={"Type": "Variable", "Variable": attachment(plugged)},
        WFCondition=2,
        WFNumberValue="0",
    )
    add("gettext", WFTextActionText="1")
    condition(group, 1)
    add("gettext", WFTextActionText="0")
    result, charging = output("Charging")
    condition(group, 2, **result)

    result, answer = output("Answer")
    add(
        "downloadurl",
        WFURL=text(address, "?level=", level, "&charging=", charging),
        WFHTTPMethod="POST",
        **result,
    )

    group = str(uuid.uuid4()).upper()
    condition(
        group,
        0,
        WFInput={"Type": "Variable", "Variable": attachment(answer)},
        WFCondition=999,
        WFConditionalActionString="success",
    )
    add(
        "notification",
        WFNotificationActionTitle="Battery level was not sent",
        WFNotificationActionBody="Check the address in the shortcut.",
        WFNotificationActionSound=False,
    )
    condition(group, 2)

    shortcut = {
        "WFWorkflowActions": actions,
        "WFWorkflowClientVersion": "2605.0.5",
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowHasOutputFallback": False,
        "WFWorkflowHasShortcutInputVariables": False,
        "WFWorkflowIcon": {
            "WFWorkflowIconGlyphNumber": 59771,
            "WFWorkflowIconStartColor": 431817727,
        },
        "WFWorkflowImportQuestions": [
            {
                "ActionIndex": question,
                "Category": "Parameter",
                "DefaultValue": "",
                "ParameterKey": "WFTextActionText",
                "Text": "Address of the baby's page, copied from Safari on the "
                "baby's phone. Example: https://baby.example.com/s/NAME",
            }
        ],
        "WFWorkflowInputContentItemClasses": [],
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowTypes": [],
    }
    with open(sys.argv[1], "wb") as file:
        plistlib.dump(shortcut, file)


if __name__ == "__main__":
    main()
