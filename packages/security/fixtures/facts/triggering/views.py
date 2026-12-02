import os
import bleach
from flask import Flask, request
from django.urls import path
from django.contrib.auth.decorators import login_required

app = Flask(__name__)


# ruleid: bpm-fact-route-flask
@app.route("/orders/<order_id>")
def order(order_id):
    cur = db.cursor()
    # ruleid: bpm-fact-sink-sql-python
    cur.execute("SELECT * FROM orders WHERE id = %s" % order_id)
    # ruleid: bpm-fact-sanitizer-python
    return bleach.clean(cur.fetchone()[0])


# ruleid: bpm-fact-auth-python
@login_required
def profile(request):
    # ruleid: bpm-fact-sink-cmd-python
    os.system("convert " + request.GET["f"])
    return None


urlpatterns = [
    # ruleid: bpm-fact-route-django
    path("profile/", profile),
]
