Pod::Spec.new do |s|
  s.name           = 'TalyvorCalls'
  s.version        = '1.0.0'
  s.summary        = 'Incoming calls on the iPhone’s own call screen, through PushKit and CallKit'
  s.license        = 'BUSL-1.1'
  s.author         = 'Talyvor'
  s.homepage       = 'https://github.com/Talyvor/talyvor-mobile'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/Talyvor/talyvor-mobile.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.swift'
  s.frameworks = 'CallKit', 'PushKit'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
end
