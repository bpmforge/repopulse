class Near
  # Not routes or guards: a hash lookup and a callback with an unrelated name.
  def show
    get_value("key")
    before_action :set_locale
    Order.where(id: params[:id])
    sanitized_name
  end
end
