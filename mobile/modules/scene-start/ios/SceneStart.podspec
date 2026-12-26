Pod::Spec.new do |s|
  s.name           = 'SceneStart'
  s.version        = '1.0.0'
  s.summary        = 'Starts the app when iOS wakes it without a window'
  s.description    = 'See mobile/modules/scene-start/README.md'
  s.author         = 'Repset'
  s.homepage       = 'https://repset.ie'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'Expo'
  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.swift'
end
