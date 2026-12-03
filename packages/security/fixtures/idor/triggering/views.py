from django.shortcuts import get_object_or_404
from flask import Flask, jsonify
from django.contrib.auth.decorators import login_required

app = Flask(__name__)


@login_required
def invoice_detail(request, pk):
    # ruleid: bpm-idor-python
    invoice = get_object_or_404(Invoice, pk=pk)
    return render(request, "invoice.html", {"invoice": invoice})


def order_detail(request, order_id):
    # ruleid: bpm-idor-python
    order = Order.objects.get(id=order_id)
    return JsonResponse(order.as_dict())


@app.route("/notes/<int:note_id>")
def note(note_id):
    # ruleid: bpm-idor-python
    n = Note.query.get_or_404(note_id)
    return jsonify(n.to_dict())
