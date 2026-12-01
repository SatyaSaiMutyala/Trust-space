/* Staff tabs: Home, Inspect, Repairs, Messages, More (More is the "All sections" screen). */
import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { FloatingTabBar } from '../components';
import OverviewScreen from '../screens/staff/OverviewScreen';
import InspectScreen from '../screens/staff/InspectScreen';
import RepairsScreen from '../screens/staff/RepairsScreen';
import MessagesScreen from '../screens/shared/MessagesScreen';
import AllSectionsScreen from '../screens/staff/AllSectionsScreen';
import useTabBadges from './useTabBadges';
import { useAccess } from '../store/access';

const Tab = createBottomTabNavigator();

export default function StaffTabs() {
  const b = useTabBadges();
  const { canSee } = useAccess();
  return (
    <Tab.Navigator tabBar={p => <FloatingTabBar {...p} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: '#FFFFFF' } }}>
      {canSee('overview') ? <Tab.Screen name="Home" component={OverviewScreen} options={{ title: 'Home', icon: 'home' }} /> : null}
      {canSee('inspections') ? <Tab.Screen name="Inspect" component={InspectScreen} options={{ title: 'Inspect', icon: 'inspect', badge: b.inspect }} /> : null}
      {canSee('tickets') ? <Tab.Screen name="Repairs" component={RepairsScreen} options={{ title: 'Repairs', icon: 'wrench', badge: b.repairs }} /> : null}
      {canSee('messages') ? <Tab.Screen name="Messages" component={MessagesScreen} options={{ title: 'Messages', icon: 'message', badge: b.messages }} /> : null}
      <Tab.Screen name="More" component={AllSectionsScreen} options={{ title: 'More', icon: 'menu' }} />
    </Tab.Navigator>
  );
}
