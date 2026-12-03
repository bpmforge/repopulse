Rails.application.routes.draw do
  # ruleid: bpm-fact-route-rails
  get "/health", to: "status#show"
  # ruleid: bpm-fact-route-rails
  post "/orders", to: "orders#create"
  # ruleid: bpm-fact-route-rails
  resources :accounts
end
