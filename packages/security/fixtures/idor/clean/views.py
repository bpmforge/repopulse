from django.shortcuts import get_object_or_404
from flask import Flask, jsonify
from flask_login import current_user
from django.contrib.auth.decorators import permission_required

app = Flask(__name__)


def invoice_detail(request, pk):
    invoice = get_object_or_404(Invoice, pk=pk, owner=request.user)
    return render(request, "invoice.html", {"invoice": invoice})


@permission_required("shop.view_order")
def order_detail(request, order_id):
    order = Order.objects.get(id=order_id)
    return JsonResponse(order.as_dict())


@app.route("/notes/<int:note_id>")
def note(note_id):
    n = Note.query.get_or_404(note_id)
    if n.user_id != current_user.id:
        abort(403)
    return jsonify(n.to_dict())


def country(request, code):
    return JsonResponse(Country.objects.get(code=code).as_dict())


class InvoiceRepository:
    def __init__(self, session):
        self.session = session

    def get(self, invoice_id):
        return self.session.get(Invoice, invoice_id)
