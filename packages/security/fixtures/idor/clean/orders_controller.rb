class OrdersController < ApplicationController
  before_action :authenticate_user!

  def show
    @order = current_user.orders.find(params[:id])
    render json: @order
  end

  def update
    @order = Order.find(params[:id])
    authorize @order
    @order.update!(order_params)
  end
end

class PlansController < ApplicationController
  load_and_authorize_resource

  def show
    @plan = Plan.find(params[:id])
  end
end
