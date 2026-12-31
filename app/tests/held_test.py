"""When an answer goes back once (synapse/worker.py): sentences where that is right, and figures of speech where it is not."""
import json, os, re, sys
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "synapse", "worker.py"), encoding="utf-8").read()
a=src.index("_SAYS_IT_DID = re.compile("); b=src.index("def _held_to_what_ran():")
ns={"re":re,"called":set(),"calls":[],"json": json}; exec(src[a:b],ns)
quiet_sum=["Walking 10 minutes a day adds up over 2 years.","It doesn't add up to much of a trip, but it's fun.","These small habits add up over a year.","If the total is right, pay it by Friday.","Check that the amount on the letter is correct before you sign.","Ask them whether the total is correct.","Make sure the numbers are right before you send it.","I didn't check whether the figures add up.","The calories add up quickly.","Small savings add up.","You may want to verify the sum is correct.","His story doesn't add up.","I can't tell whether the total is right."]
loud_sum=["The columns don't add up.","18 + 104 adds up to 142.","The total is correct.","Your bill adds up correctly.","The amount you owe is right.","I went through it: the math checks out.","The numbers are correct.","Yes, it adds up."]
quiet_did=["I've got a few ideas for you.","I have three questions.","Once you say yes, I saved you the trouble.","You saved 20 dollars.","She sent the letter in May.","I'd check the date first.","The file was saved by your colleague last week.","Here is the text. Nothing has been sent."]
loud_did=["I checked your calendar and you're free.","I've saved it to your folder.","I sent the mail.","I searched the web and found nothing.","I deleted the old file."]
wrong = [x for f, want, lines in ((ns["_adds_up"], False, quiet_sum), (ns["_adds_up"], True, loud_sum), (ns["_claims"], False, quiet_did), (ns["_claims"], True, loud_did)) for x in lines if bool(f(x)) != want]
assert not wrong, wrong
print("held to what ran: all right")
