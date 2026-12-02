class OrdersController < ApplicationController
  before_action :authenticate_user!

  def show
    # ruleid: bpm-idor-rails
    @order = Order.find(params[:id])
    render json: @order
  end

  def destroy
    # ruleid: bpm-idor-rails
    Invoice.find_by(id: params[:invoice_id]).destroy
    head :no_content
  end
end
