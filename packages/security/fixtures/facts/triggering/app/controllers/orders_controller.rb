class OrdersController < ApplicationController
  # ruleid: bpm-fact-auth-rails
  before_action :authenticate_user!

  def show
    # ruleid: bpm-fact-sink-sql-ruby
    rows = Order.find_by_sql("SELECT * FROM orders WHERE id = #{params[:id]}")
    # ruleid: bpm-fact-sanitizer-ruby
    @note = ERB::Util.html_escape(params[:note])
    # ruleid: bpm-fact-sink-cmd-ruby
    system("lpr #{params[:file]}")
    render json: rows
  end
end
